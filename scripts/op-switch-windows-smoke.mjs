import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const executable = resolve(
  process.argv[2] ?? "src-tauri/target/release/op-switch.exe",
);
const root = await mkdtemp(join(tmpdir(), "op-switch-smoke-"));
const global = join(root, "global");
const project = join(root, "workspace");
const globalJson = join(global, "opencode.json");
const globalJsonc = join(global, "opencode.jsonc");
const initial =
  '{\r\n  // Retain this comment\r\n  "model": "global/high",\r\n  "provider": { "legacy": { "npm": "@ai-sdk/openai-compatible" } },\r\n  "providers": { "test-fast": { "package": "aisdk:@ai-sdk/openai", "models": { "gpt-6.2-sol": { "body": { "service_tier": "priority", "store": false }, "variants": [{ "id": "high", "settings": { "reasoningEffort": "high" } }] } } } },\r\n}\r\n';
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}
const port = await freePort();

const registry =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\CC Switch";
const ccBefore = spawnSync("reg", ["query", registry], {
  encoding: "utf8",
}).stdout;
await Promise.all([mkdir(global), mkdir(project)]);
await Promise.all([
  writeFile(globalJson, '{"model":"global/low"}\n'),
  writeFile(globalJsonc, initial),
  writeFile(join(project, "opencode.json"), '{"model":"project/selected"}\n'),
]);

const env = {
  ...process.env,
  LOCALAPPDATA: join(root, "local"),
  APPDATA: join(root, "roaming"),
  XDG_CONFIG_HOME: join(root, "config"),
  XDG_DATA_HOME: join(root, "data"),
  XDG_STATE_HOME: join(root, "state"),
  OPENCODE_CONFIG_DIR: global,
  OPENCODE_CONFIG: "",
  OPENCODE_CONFIG_CONTENT: "{}",
  OPENCODE_PASSWORD: "",
  OPENCODE_SERVER_PASSWORD: "",
  OPENCODE_TEST_HOME: root,
  WEBVIEW2_USER_DATA_FOLDER: join(root, "webview"),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
};
const app = spawn(executable, [], {
  env,
  stdio: "ignore",
});

async function waitForPage() {
  for (let index = 0; index < 120; index += 1) {
    if (app.exitCode !== null)
      throw new Error(`OP Switch exited (${app.exitCode})`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1000),
      });
      const targets = await response.json();
      const page = targets.find(
        (target) => target.type === "page" && target.webSocketDebuggerUrl,
      );
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* The WebView initializes asynchronously. */
    }
    await delay(250);
  }
  throw new Error("WebView did not start");
}

let socket;
let openCode;
let desktopBundle;
let endpointFixture;
try {
  socket = new WebSocket(await waitForPage());
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  async function request(method, params) {
    const id = ++nextId;
    const result = Promise.withResolvers();
    const listener = (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      socket.removeEventListener("message", listener);
      if (message.error || message.result.exceptionDetails) {
        result.reject(
          new Error(
            message.result?.exceptionDetails?.exception?.description ??
              JSON.stringify(message.error),
          ),
        );
      } else result.resolve(message.result);
    };
    socket.addEventListener("message", listener);
    socket.send(
      JSON.stringify({
        id,
        method,
        params,
      }),
    );
    return result.promise;
  }
  async function evaluate(expression) {
    const response = await request("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    }).catch((error) => {
      throw new Error(`Evaluation failed: ${expression}`, { cause: error });
    });
    return response.result.value;
  }
  const invoke = (command, args) =>
    evaluate(
      `window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`,
    );
  for (let index = 0; index < 40; index += 1) {
    if (await evaluate('Boolean(document.querySelector("h1"))')) break;
    await delay(250);
  }
  assert.equal(
    await evaluate('document.querySelector("h1")?.textContent'),
    "供应商与模型",
  );

  const click = (selector, label) =>
    evaluate(
      `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((button) => button.textContent.trim() === ${JSON.stringify(label)})?.click()`,
    );
  const waitFor = async (expression) => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (await evaluate(expression)) return;
      await delay(100);
    }
    throw new Error(`The app did not reach the expected state: ${expression}`);
  };
  const setInput = (selector, value) =>
    evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (
      await evaluate(
        'Boolean(document.querySelector(".op-provider-card.is-current") || document.querySelector(".op-model-actions button"))',
      )
    )
      break;
    await delay(100);
  }
  await click(".op-model-actions button", "gpt-6.2-sol");
  assert.equal(
    await evaluate('document.querySelector("[role=dialog] h2")?.textContent'),
    "编辑 test-fast",
  );
  await evaluate(
    `Promise.all(document.querySelector('[role=dialog]').getAnimations().map((animation) => animation.finished.catch(() => {})))`,
  );
  for (const width of [480, 960, 1440]) {
    await request("Emulation.setDeviceMetricsOverride", {
      width,
      height: width === 480 ? 400 : 750,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await evaluate(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    const size = await evaluate(`(() => {
      const dialog = document.querySelector('[role=dialog]').getBoundingClientRect();
      const main = document.querySelector('.op-content');
      const style = getComputedStyle(document.querySelector('[role=dialog]'));
      const overflowing = [...main.children].filter((child) => child.scrollWidth > child.clientWidth + 2).map((child) => child.className);
      return { width: innerWidth, height: innerHeight, scroll: main.scrollWidth, available: main.clientWidth, left: dialog.left, right: dialog.right, top: dialog.top, bottom: dialog.bottom, maxWidth: style.maxWidth, maxHeight: style.maxHeight, overflow: overflowing }
    })()`);
    assert.ok(
      size.scroll <= size.available + 1 &&
        size.left >= 0 &&
        size.right <= size.width + 1 &&
        size.top >= 0 &&
        size.bottom <= size.height + 1,
      `Layout at ${width}px: ${JSON.stringify(size)}`,
    );
  }
  await request("Emulation.clearDeviceMetricsOverride", {});
  assert.equal(
    await evaluate(
      `Array.from(document.querySelectorAll('.op-efforts label')).find((item) => item.textContent.trim() === 'high').querySelector('input').checked`,
    ),
    true,
    "existing reasoning variants are displayed",
  );
  assert.equal(
    await evaluate('document.querySelector("[role=switch]")?.checked'),
    true,
  );
  await evaluate('document.querySelector("[role=switch]").click()');
  assert.equal(
    await evaluate('document.querySelector("[role=switch]")?.checked'),
    false,
  );
  await click("[role=dialog] button", "预览更改");
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await evaluate('document.body.textContent.includes("确认写入")')) break;
    await delay(100);
  }
  await evaluate(
    `Array.from(Array.from(document.querySelectorAll('[role=dialog]')).at(-1).querySelectorAll('button')).find((button) => button.textContent.trim() === '取消').click()`,
  );
  assert.equal(
    await evaluate('document.querySelector("[role=switch]")?.checked'),
    false,
    "cancelled preview keeps the editor state",
  );
  await click("[role=dialog] button", "添加模型");
  await evaluate(`(() => {
    const input = [...document.querySelectorAll('.op-model-data input')].find((item) => item.placeholder === '填入端点使用的模型 ID');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'gpt-6.1-sol');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await click("[role=dialog] button", "自动配置并添加");
  assert.ok(
    await evaluate(
      `Array.from(document.querySelectorAll('.op-model-data input[type=number]')).every((input) => Number(input.value) > 0)`,
    ),
    "new models have assigned token limits",
  );
  await click("[role=dialog] button", "取消");
  assert.equal(
    await readFile(globalJsonc, "utf8"),
    initial,
    "cancel leaves the config unchanged",
  );

  await click(".op-model-actions button", "gpt-6.2-sol");
  await evaluate(
    `Array.from(document.querySelectorAll('.op-efforts label')).find((item) => item.textContent.trim() === 'max').querySelector('input').click()`,
  );
  await click("[role=dialog] button", "预览更改");
  await waitFor('document.body.textContent.includes("档位 high、max")');
  await click("[role=dialog] button", "确认写入");
  await waitFor(
    '!document.querySelector("[role=dialog]") && document.body.textContent.includes("已写入配置")',
  );
  const edited = (
    await invoke("inspect_config", { context: { project: null } })
  ).find(({ id }) => id === globalJsonc).config;
  assert.deepEqual(
    edited.providers["test-fast"].models["gpt-6.2-sol"].variants.map(
      ({ id }) => id,
    ),
    ["high", "max"],
  );
  assert.deepEqual(edited.providers["test-fast"].models["gpt-6.2-sol"].body, {
    service_tier: "priority",
    store: false,
  });
  await writeFile(globalJsonc, initial);
  await evaluate(`document.querySelector('[aria-label="刷新配置"]').click()`);

  await click(".op-heading button", "添加供应商");
  await click("[role=dialog] button", "手动选择");
  await waitFor(
    'document.querySelector("[role=alert]")?.textContent.includes("请输入有效的 API 端点")',
  );
  endpointFixture = createHttpServer((request, response) => {
    if (request.url !== "/v1/models") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(
      JSON.stringify({
        data: Array.from({ length: 280 }, (_, index) => ({
          id: `model-${String(index).padStart(3, "0")}`,
        })),
      }),
    );
  });
  await new Promise((resolve, reject) =>
    endpointFixture.listen(0, "127.0.0.1", resolve).once("error", reject),
  );
  await setInput(
    '[role="dialog"] input[type="url"]',
    `http://127.0.0.1:${endpointFixture.address().port}/v1`,
  );
  await click("[role=dialog] button", "从端点获取模型");
  await waitFor(
    'document.querySelector(".op-picker-footer")?.textContent.includes("280 个模型")',
  );
  await evaluate(`document.querySelector('[aria-label="下一页"]').click()`);
  await waitFor(
    'document.querySelector(".op-picker-footer")?.textContent.includes("第 2 / 12 页")',
  );
  await setInput('[aria-label="搜索端点模型目录"]', "279");
  await waitFor(
    'document.querySelector(".op-picker .op-model-list label")?.textContent === "model-279"',
  );
  await evaluate(
    `document.querySelector('.op-picker .op-model-list input').click()`,
  );
  await click(".op-picker-toolbar button", "已选 1");
  await waitFor(
    'document.querySelector(".op-picker .op-model-list input")?.checked',
  );
  await evaluate(`document.querySelector('[aria-label="关闭"]').click()`);

  await click(".op-sidebar nav button", "设置");
  await click(".op-tabs button", "深色");
  await waitFor('document.documentElement.classList.contains("dark")');
  assert.equal(
    await evaluate('localStorage.getItem("opswitch-theme")'),
    "dark",
  );
  await click(".op-sidebar nav button", "OpenCode 外观");
  await click(".op-tabs button", "OpenCode Desktop");
  await click("[aria-label='桌面主题预设'] button", "海岸");
  assert.equal(
    await evaluate('document.querySelector("[aria-label=背景十六进制]").value'),
    "#ecf5ff",
  );
  const cancelledTheme = `smoke-cancel-${process.pid}`;
  await setInput('.op-content input[pattern="[a-zA-Z0-9_-]+"]', cancelledTheme);
  await click(".op-content button", "保存主题");
  await waitFor('document.body.textContent.includes("确认写入")');
  assert.equal(
    (await invoke("read_desktop_theme", { id: cancelledTheme })).theme,
    null,
  );
  await click("[role=dialog] button", "取消");
  await click(".op-sidebar nav button", "代理与扩展");
  await click(".op-resource-tabs button", "命令");
  await click(".op-panel button", "添加命令");
  await waitFor('Boolean(document.querySelector("[role=dialog] textarea"))');
  await click("[role=dialog] button", "取消");
  const selectValue = (selector, value) =>
    evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await selectValue('[aria-label="更多设置"]', "permissions");
  await waitFor('Boolean(document.querySelector(".op-inline-form"))');
  await click(".op-sidebar nav button", "运行状态");
  await waitFor(
    'document.querySelector(".op-runtime-cards")?.textContent.includes("后台服务")',
  );

  await writeFile(globalJson, "{}\n");
  const serverFixture = {
    type: "remote",
    url: "https://example.invalid/mcp",
    oauth: false,
    headers: { Authorization: "{env:MCP_TOKEN}" },
    disabled: true,
  };
  await writeFile(
    globalJsonc,
    initial
      .replace(/  "model": "global\/high",\r\n/, "")
      .replace(
        /\r\n}\r\n$/,
        `\r\n  "mcp": ${JSON.stringify({ servers: { "test-mcp": serverFixture } })}\r\n}\r\n`,
      ),
  );
  await click(".op-sidebar nav button", "供应商与模型");
  await evaluate(`document.querySelector('[aria-label="刷新配置"]').click()`);
  await waitFor(
    'document.querySelector(".op-default-card strong")?.textContent === "由 OpenCode 选择"',
  );
  await click(".op-default-card button", "调整默认模型");
  await click("[role=dialog] .op-model-list button", "test-fast/gpt-6.2-sol");
  await selectValue(".op-model-selection select", "high");
  const confirmWrite = async () => {
    await waitFor('document.body.textContent.includes("确认写入")');
    await click("[role=dialog] button", "确认写入");
  };
  await click("[role=dialog] button", "预览更改");
  await confirmWrite();
  await waitFor(
    'document.querySelector(".op-default-card strong")?.textContent === "test-fast/gpt-6.2-sol" && document.querySelector(".op-default-card")?.textContent.includes("默认思考强度 · high")',
  );

  const switchState = (name, checked) =>
    waitFor(
      `document.querySelector('[aria-label="${name} 启用"]')?.getAttribute('aria-checked') === '${checked}'`,
    );
  const toggleSwitch = (name) =>
    evaluate(`document.querySelector('[aria-label="${name} 启用"]').click()`);
  await click(".op-sidebar nav button", "MCP");
  await switchState("test-mcp", false);
  for (const enabled of [true, false]) {
    await toggleSwitch("test-mcp");
    await confirmWrite();
    await switchState("test-mcp", enabled);
  }
  const toggled = (
    await invoke("inspect_config", { context: { project: null } })
  ).find(({ id }) => id === globalJsonc).config;
  assert.deepEqual(toggled.mcp.servers["test-mcp"], serverFixture);
  assert.equal(
    toggled.providers["test-fast"].models["gpt-6.2-sol"].settings
      .reasoningEffort,
    "high",
  );
  await writeFile(globalJson, '{"model":"global/low"}\n');
  await writeFile(globalJsonc, initial);

  const globalSkill = join(global, "skills", "local-review");
  await mkdir(globalSkill, { recursive: true });
  await writeFile(
    join(globalSkill, "SKILL.md"),
    "---\ndescription: fixture\n---\nReview files.\n",
  );
  await writeFile(join(globalSkill, "reference.txt"), "skill attachment");
  await click(".op-sidebar nav button", "代理与扩展");
  await click(".op-resource-tabs button", "技能");
  await switchState("local-review", true);
  await toggleSwitch("local-review");
  await switchState("local-review", false);
  await assert.rejects(readFile(join(globalSkill, "SKILL.md")), {
    code: "ENOENT",
  });
  assert.equal(
    await readFile(
      join(
        global,
        "skills",
        ".opswitch-disabled",
        "local-review",
        "reference.txt",
      ),
      "utf8",
    ),
    "skill attachment",
  );
  await toggleSwitch("local-review");
  await switchState("local-review", true);
  assert.equal(
    await readFile(join(globalSkill, "reference.txt"), "utf8"),
    "skill attachment",
  );
  await click(".op-sidebar nav button", "设置");
  assert.equal(
    await evaluate(
      'Array.from(document.querySelectorAll(".op-sidebar nav button")).some((button) => button.textContent.trim() === "配置文件")',
    ),
    false,
  );
  await waitFor(
    'Array.from(document.querySelectorAll("summary")).some((item) => item.textContent.trim() === "配置文件与优先级")',
  );

  await invoke("plugin:window|close", { label: "main" });
  assert.equal(
    await invoke("plugin:window|is_visible", { label: "main" }),
    false,
    "close hides the app to the tray",
  );
  assert.equal(app.exitCode, null);
  const secondLaunch = spawn(executable, [], { env, stdio: "ignore" });
  await new Promise((resolve, reject) => {
    secondLaunch.once("exit", resolve);
    secondLaunch.once("error", reject);
  });
  assert.equal(
    await invoke("plugin:window|is_visible", { label: "main" }),
    true,
    "second launch restores the window",
  );

  const context = { project };
  const sources = await invoke("inspect_config", { context });
  const indexOf = (node) => sources.findIndex(({ id }) => id === node);
  assert.ok(
    indexOf(globalJson) >= 0 && indexOf(globalJson) < indexOf(globalJsonc),
  );
  assert.ok(indexOf(globalJsonc) < indexOf(join(project, "opencode.json")));
  const target = sources[indexOf(globalJsonc)];
  const desktopThemeID = `smoke-theme-${process.pid}`;
  const palette = {
    neutral: "#172e25",
    ink: "#f1f4ee",
    primary: "#b8df90",
    success: "#82c6a0",
    warning: "#edbd83",
    error: "#fa999d",
    info: "#9ec6eb",
  };
  const desktopPlugin = await invoke("install_desktop_theme", {
    theme: {
      $schema: "https://opencode.ai/desktop-theme.json",
      id: desktopThemeID,
      name: "Smoke theme",
      light: { palette },
      dark: { palette },
    },
  });
  desktopBundle = join(fileURLToPath(desktopPlugin), "gui-experimental.cjs");
  assert.match(await readFile(desktopBundle, "utf8"), /ctx\.add\(Theme, /);
  const readTheme = await invoke("read_desktop_theme", { id: desktopThemeID });
  assert.equal(readTheme.package, desktopPlugin);
  assert.deepEqual(readTheme.theme.dark.palette, palette);
  const changes = [
    { path: ["provider", "legacy"], remove: true },
    {
      path: ["providers", "legacy"],
      value: { package: "aisdk:@ai-sdk/openai-compatible" },
    },
    {
      path: ["providers", "gateway"],
      value: {
        package: "@opencode/ai/providers/openai-compatible",
        settings: {
          baseURL: "http://127.0.0.1:9999/v1",
          apiKey: "{env:SMOKE_KEY}",
        },
        models: {
          sol: {
            modelID: "gpt-6.2-sol",
            limit: { context: 525000, output: 128000 },
          },
        },
      },
    },
    {
      path: ["mcp", "servers", "smoke"],
      value: {
        type: "remote",
        url: "http://127.0.0.1:9999/mcp",
        disabled: true,
      },
    },
    { path: ["plugins"], value: [{ package: desktopPlugin }] },
  ];
  const edit = { context, id: target.id, revision: target.revision, changes };
  const preview = await invoke("preview_config", { edit });
  assert.equal(preview.before, initial);
  assert.match(preview.after, /\/\/ Retain this comment\r\n/);
  assert.equal(await readFile(globalJsonc, "utf8"), initial);
  await invoke("apply_config", { edit, approval: preview.revision });
  assert.equal(await readFile(globalJsonc, "utf8"), preview.after);
  const updated = await invoke("inspect_config", { context });
  const configuration = updated.find(({ id }) => id === globalJsonc).config;
  assert.equal(
    configuration.providers.gateway.models.sol.modelID,
    "gpt-6.2-sol",
  );
  assert.equal(configuration.mcp.servers.smoke.disabled, true);
  assert.equal(configuration.provider.legacy, undefined);
  const name = "pine-smoke";
  const theme = JSON.parse(
    await readFile("src/opswitch/cli-theme-template.json", "utf8"),
  );
  const originalTheme = await invoke("read_definition", {
    context,
    scope: "global",
    kind: "themes",
    name,
  });
  await invoke("write_definition", {
    edit: {
      context,
      scope: "global",
      kind: "themes",
      name,
      revision: originalTheme.revision,
      content: JSON.stringify(theme),
    },
  });
  assert.equal(
    JSON.parse(await readFile(join(global, "themes", `${name}.json`), "utf8"))
      .$schema,
    theme.$schema,
  );
  const skill = join(root, "smoke-skill");
  await mkdir(join(skill, "references"), { recursive: true });
  await writeFile(
    join(skill, "SKILL.md"),
    "---\nname: smoke-skill\ndescription: smoke test skill\n---\n",
  );
  await writeFile(join(skill, "references", "note.md"), "Reference fixture");
  assert.equal(
    await invoke("import_skill", {
      context,
      scope: "project",
      directory: skill,
    }),
    "smoke-skill",
  );
  assert.equal(
    await readFile(
      join(
        project,
        ".opencode",
        "skills",
        "smoke-skill",
        "references",
        "note.md",
      ),
      "utf8",
    ),
    "Reference fixture",
  );

  if (process.env.OPSWITCH_SMOKE_OPENCODE) {
    const serverPort = await freePort();
    const password = "isolated-smoke-test";
    let diagnostics = "";
    openCode = spawn(
      process.env.OPSWITCH_SMOKE_OPENCODE,
      [
        "serve",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(serverPort),
        "--print-logs",
        "--log-level",
        "debug",
      ],
      {
        cwd: project,
        env: {
          ...env,
          OPENCODE_PASSWORD: password,
          OPENCODE_CLIENT: "desktop",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    for (const stream of [openCode.stdout, openCode.stderr]) {
      stream.on("data", (chunk) => {
        diagnostics = (diagnostics + chunk.toString()).slice(-24000);
      });
    }
    const endpoint = new URL(`http://127.0.0.1:${serverPort}/api/config`);
    endpoint.searchParams.set("location[directory]", project);
    let effective;
    let failure = "connection not ready";
    for (let index = 0; index < 100; index += 1) {
      if (openCode.exitCode !== null)
        throw new Error(
          `OpenCode exited (${openCode.exitCode})\n${diagnostics.slice(-1500)}`,
        );
      try {
        const response = await fetch(endpoint, {
          signal: AbortSignal.timeout(1000),
          headers: {
            Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
          },
        });
        if (response.ok) {
          effective = await response.json();
          break;
        }
        failure = `HTTP ${response.status}`;
      } catch (error) {
        failure = String(error);
      }
      await delay(250);
    }
    assert.ok(
      effective,
      `OpenCode did not return its configuration (${failure})\n${diagnostics}`,
    );
    const loaded = JSON.stringify(effective);
    for (const expected of ["selected", "gpt-6.2-sol", "smoke"])
      assert.ok(loaded.includes(expected), `OpenCode did not load ${expected}`);
    const pluginEndpoint = new URL(endpoint);
    pluginEndpoint.pathname = "/api/plugin";
    let activePlugins;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const plugins = await fetch(pluginEndpoint, {
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
        },
      });
      assert.ok(
        plugins.ok,
        `Failed to list OpenCode plugins (HTTP ${plugins.status})`,
      );
      activePlugins = await plugins.json();
      if (JSON.stringify(activePlugins).includes(desktopThemeID)) break;
      await delay(250);
    }
    assert.ok(
      JSON.stringify(activePlugins).includes(desktopThemeID),
      `OpenCode did not discover the desktop theme plugin. Active plugins: ${JSON.stringify(activePlugins).slice(0, 350)}. Config contains theme: ${loaded.includes(desktopThemeID)}. Logs: ${diagnostics
        .split("\n")
        .filter((line) => /theme-|plugin|watcher|error/i.test(line))
        .slice(-18)
        .join("\n")}`,
    );
    const skillEndpoint = new URL(endpoint);
    skillEndpoint.pathname = "/api/skill";
    const waitForSkill = async (expected) => {
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const response = await fetch(skillEndpoint, {
          signal: AbortSignal.timeout(3000),
          headers: {
            Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
          },
        });
        assert.ok(
          response.ok,
          `Failed to list skills (HTTP ${response.status})`,
        );
        const { data } = await response.json();
        const present = data.some(({ id }) => id === "smoke-skill");
        if (present === expected) return;
        await delay(250);
      }
      assert.fail(
        `OpenCode skill discovery did not reflect enabled=${expected}`,
      );
    };
    await waitForSkill(true);
    for (const enabled of [false, true]) {
      await invoke("set_skill_enabled", {
        context,
        scope: "project",
        name: "smoke-skill",
        enabled,
      });
      await waitForSkill(enabled);
    }
    console.log(
      "Isolated OpenCode V2 loaded the project, native provider, MCP configuration and skill state.",
    );
  }
  const backups = await invoke("list_backups", {});
  const configBackup = backups.find((item) => item.path === globalJsonc);
  assert.ok(configBackup);
  await writeFile(globalJsonc, `${preview.after}\r\n// external edit\r\n`);
  await assert.rejects(invoke("restore_backup", { id: configBackup.id }));
  await writeFile(globalJsonc, preview.after);
  await invoke("restore_backup", { id: configBackup.id });
  assert.equal(await readFile(globalJsonc, "utf8"), initial);
  assert.equal(await readFile(globalJson, "utf8"), '{"model":"global/low"}\n');
  assert.equal(
    spawnSync("reg", ["query", registry], { encoding: "utf8" }).stdout,
    ccBefore,
  );
  console.log(
    "Windows WebView, config precedence, provider and MCP edits, JSONC preservation, conflict detection, rollback: passed.",
  );
} finally {
  endpointFixture?.close();
  socket?.close();
  if (app.exitCode === null) {
    spawnSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  }
  if (openCode?.exitCode === null) {
    spawnSync("taskkill", ["/PID", String(openCode.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  }
  const records = join(
    process.env.LOCALAPPDATA,
    "io.opswitch.desktop",
    "backups",
  );
  for (const name of await readdir(records).catch(() => [])) {
    if (!/^[a-f0-9-]{36}\.json$/i.test(name)) continue;
    const file = join(records, name);
    try {
      const record = JSON.parse(await readFile(file, "utf8"));
      const target = relative(root, record.path);
      if (
        record.path === desktopBundle ||
        (target &&
          !isAbsolute(target) &&
          !target.startsWith(`..${sep}`) &&
          target !== "..")
      )
        await rm(file);
    } catch {
      /* Leave unrelated or unreadable records alone. */
    }
  }
  if (desktopBundle) await rm(desktopBundle, { force: true });
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 250,
  });
}
