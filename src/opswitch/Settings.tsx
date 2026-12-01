import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  chooseTarget,
  object,
  printable,
  text,
  type Context,
  type Source,
} from "./domain";
import {
  defaults,
  effortOptions,
  validPreferences,
  type Preference,
} from "./models";
import { Definitions, type Queue } from "./Resources";
import { Button, Editor, ErrorText, Field, Panel } from "./ui";
import cliThemeTemplate from "./cli-theme-template.json";

const tokens = {
  neutral: "背景",
  ink: "文字",
  primary: "强调",
  success: "成功",
  warning: "警告",
  error: "错误",
  info: "信息",
} as const;
type Palette = Record<keyof typeof tokens, string>;
const light: Palette = {
  neutral: "#f1f4ee",
  ink: "#172e25",
  primary: "#2b6852",
  success: "#37765c",
  warning: "#97611d",
  error: "#ad4249",
  info: "#316797",
};
const dark: Palette = {
  neutral: "#16241f",
  ink: "#ecf5ec",
  primary: "#b8df90",
  success: "#82c6a0",
  warning: "#edbd83",
  error: "#fa999d",
  info: "#9ec6eb",
};
const palettesByName = {
  松间: { light, dark },
  海岸: {
    light: { ...light, neutral: "#ecf5ff", ink: "#182e48", primary: "#195ca9" },
    dark: { ...dark, neutral: "#121f32", ink: "#e5f1ff", primary: "#8bc1ff" },
  },
  暮色: {
    light: { ...light, neutral: "#f8f1fc", ink: "#40274e", primary: "#78449b" },
    dark: { ...dark, neutral: "#221b2e", ink: "#f1e8f7", primary: "#dcaff7" },
  },
};
const builtIns = [
  "opencode",
  "system",
  "aura",
  "ayu",
  "carbonfox",
  "catppuccin",
  "catppuccin-frappe",
  "catppuccin-macchiato",
  "cobalt2",
  "cursor",
  "dracula",
  "everforest",
  "flexoki",
  "github",
  "gruvbox",
  "kanagawa",
  "lucent-orng",
  "material",
  "matrix",
  "mercury",
  "monokai",
  "nightowl",
  "nord",
  "one-dark",
  "opencode-classic",
  "orng",
  "osaka-jade",
  "palenight",
  "rosepine",
  "solarized",
  "synthwave84",
  "tokyonight",
  "vercel",
  "vesper",
  "zenburn",
];

export function Preferences({
  value,
  save,
}: {
  value: Preference;
  save: (value: Preference) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [notice, setNotice] = useState("");
  const update = (key: keyof Preference, value: number | string) => {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setNotice("");
  };
  return (
    <form
      className="op-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (validPreferences(draft)) {
          save(draft);
          setNotice("已保存模型偏好");
        }
      }}
    >
      <Panel title="已知模型">
        <div className="op-grid three">
          <Field label="上下文比例（%）">
            <input
              type="number"
              min="1"
              max="100"
              required
              value={draft.knownPercent}
              onChange={(e) => update("knownPercent", Number(e.target.value))}
            />
          </Field>
          <Field label="上下文上限（0 = 不限）">
            <input
              type="number"
              min="0"
              required
              value={draft.knownCap}
              onChange={(e) => update("knownCap", Number(e.target.value))}
            />
          </Field>
          <Effort
            value={draft.knownEffort}
            change={(value) => update("knownEffort", value)}
          />
        </div>
      </Panel>
      <Panel title="未知模型">
        <div className="op-grid three">
          <Field label="估计上下文">
            <input
              type="number"
              min="256"
              required
              value={draft.unknownContext}
              onChange={(e) => update("unknownContext", Number(e.target.value))}
            />
          </Field>
          <Field label="估计输出上限">
            <input
              type="number"
              min="1"
              required
              value={draft.unknownOutput}
              onChange={(e) => update("unknownOutput", Number(e.target.value))}
            />
          </Field>
          <Field label="默认勾选的思考档位">
            <select
              value={draft.unknownVariant}
              onChange={(e) => update("unknownVariant", e.target.value)}
            >
              <option value="">不预选</option>
              {effortOptions.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </Field>
          <Effort
            label="未选档位时的思考强度"
            value={draft.unknownEffort}
            change={(value) => update("unknownEffort", value)}
          />
        </div>
      </Panel>
      {!validPreferences(draft) && (
        <ErrorText error="输出上限须小于上下文。上下文上限可设为 0，或至少 256。" />
      )}
      <div className="op-actions">
        <Button type="submit" disabled={!validPreferences(draft)}>
          保存偏好
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setDraft(defaults);
            setNotice("");
          }}
        >
          恢复默认值
        </Button>
      </div>
      {notice && <p role="status">{notice}</p>}
    </form>
  );
}

function Effort({
  label = "偏好思考档位",
  value,
  change,
}: {
  label?: string;
  value: string;
  change: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <select value={value} onChange={(e) => change(e.target.value)}>
        <option value="">使用模型默认档位</option>
        {["low", "medium", "high", "xhigh", "max"].map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
    </Field>
  );
}

export function Appearance({
  sources,
  context,
  scope,
  enabled,
  queue,
  refresh,
}: {
  sources: Source[];
  context: Context;
  scope: "global" | "project";
  enabled: boolean;
  queue: Queue;
  refresh: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"cli" | "desktop">("cli");
  const [themes, setThemes] = useState<string[]>([]);
  const [themeRefresh, setThemeRefresh] = useState(0);
  useEffect(() => {
    if (mode !== "cli") return;
    let active = true;
    void invoke<{ name: string }[]>("list_definitions", {
      context,
      scope,
      kind: "themes",
    }).then(
      (items) => {
        if (active) setThemes(items.map(({ name }) => name));
      },
      () => {
        if (active) setThemes([]);
      },
    );
    return () => {
      active = false;
    };
  }, [context, scope, mode, themeRefresh]);
  return (
    <>
      <div className="op-tabs">
        <button
          type="button"
          className={mode === "cli" ? "selected" : ""}
          aria-pressed={mode === "cli"}
          onClick={() => setMode("cli")}
        >
          CLI / TUI
        </button>
        <button
          type="button"
          className={mode === "desktop" ? "selected" : ""}
          aria-pressed={mode === "desktop"}
          onClick={() => setMode("desktop")}
        >
          OpenCode Desktop
        </button>
      </div>
      {mode === "cli" ? (
        <>
          <CliSettings
            key={sources.find((item) => item.kind === "cli")?.revision}
            source={sources.find((item) => item.kind === "cli")}
            queue={queue}
            enabled={enabled}
            themes={themes}
          />
          <CliTheme
            context={context}
            scope={scope}
            enabled={enabled}
            refresh={async () => {
              setThemeRefresh((value) => value + 1);
              await refresh();
            }}
          />
          <Definitions
            key={`theme:${scope}:${context.project}:${themeRefresh}`}
            context={context}
            scope={scope}
            kind="themes"
          />
        </>
      ) : (
        <DesktopTheme
          source={chooseTarget(sources, "global")}
          queue={queue}
          enabled={enabled}
        />
      )}
    </>
  );
}

function CliSettings({
  source,
  queue,
  enabled,
  themes,
}: {
  source?: Source;
  queue: Queue;
  enabled: boolean;
  themes: string[];
}) {
  const [name, setName] = useState(text(object(source?.config?.theme).name));
  const [mode, setMode] = useState(
    text(object(source?.config?.theme).mode) || "system",
  );
  const [error, setError] = useState("");
  return (
    <Panel title="CLI 主题选择">
      <form
        className="op-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!source || !name.trim()) return;
          void queue(
            source,
            [
              { path: ["theme", "name"], value: name.trim() },
              { path: ["theme", "mode"], value: mode },
            ],
            "设置 CLI 主题",
          ).catch((error) => setError(String(error)));
        }}
      >
        <div className="op-grid two">
          <Field label="主题名称">
            <input
              list="op-cli-themes"
              value={name}
              required
              onChange={(e) => setName(e.target.value)}
              placeholder="opencode"
            />
          </Field>
          <datalist id="op-cli-themes">
            {[...new Set([...builtIns, ...themes])].map((id) => (
              <option key={id} value={id} />
            ))}
          </datalist>
          <Field label="外观模式">
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="system">跟随系统</option>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select>
          </Field>
        </div>
        <Button type="submit" disabled={!enabled || !source}>
          预览设置
        </Button>
        <ErrorText error={error} />
      </form>
      <details>
        <summary>快捷键</summary>
        <div className="op-stack">
          <Keybinds source={source} queue={queue} enabled={enabled} />
        </div>
      </details>
    </Panel>
  );
}

function Keybinds({
  source,
  queue,
  enabled,
}: {
  source?: Source;
  queue: Queue;
  enabled: boolean;
}) {
  const [keys, setKeys] = useState(printable(source?.config?.keybinds ?? {}));
  const [error, setError] = useState("");
  return (
    <>
      <Editor label="CLI 快捷键 JSON" value={keys} onChange={setKeys} />
      <Button
        disabled={!source || !enabled}
        onClick={async () => {
          try {
            if (source)
              await queue(
                source,
                [{ path: ["keybinds"], value: JSON.parse(keys) }],
                "更新 CLI 快捷键",
              );
          } catch (error) {
            setError(String(error));
          }
        }}
      >
        预览快捷键修改
      </Button>
      <ErrorText error={error} />
    </>
  );
}

function ColorPreview({ palette, label }: { palette: Palette; label: string }) {
  return (
    <div
      className="op-theme-preview"
      style={{ background: palette.neutral, color: palette.ink }}
    >
      <strong>{label}</strong>
      <span style={{ color: palette.primary }}>构建 · 当前会话</span>
      <code>❯ 继续处理当前任务</code>
      <div>
        <i style={{ background: palette.success }} />
        <i style={{ background: palette.warning }} />
        <i style={{ background: palette.error }} />
        <i style={{ background: palette.info }} />
      </div>
    </div>
  );
}

function ColorField({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
}) {
  return (
    <div className="op-color-edit">
      <span>{label}</span>
      <div>
        <input
          aria-label={`${label}取色器`}
          type="color"
          value={/^#[\da-f]{6}$/i.test(value) ? value : "#000000"}
          onChange={(event) => change(event.target.value)}
        />
        <input
          aria-label={`${label}十六进制`}
          spellCheck={false}
          value={value}
          required
          pattern="#[0-9a-fA-F]{6}"
          maxLength={7}
          onChange={(event) => change(event.target.value)}
        />
      </div>
    </div>
  );
}

type DesktopThemeFile = {
  package: string;
  revision: string;
  theme: {
    id: string;
    name: string;
    light: { palette: Palette };
    dark: { palette: Palette };
  } | null;
};

function DesktopTheme({
  source,
  queue,
  enabled,
}: {
  source?: Source;
  queue: Queue;
  enabled: boolean;
}) {
  const [name, setName] = useState("松间");
  const [id, setId] = useState("pine");
  const [palettes, setPalettes] = useState({ light, dark });
  const [mode, setMode] = useState<"light" | "dark">("light");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<{ id: string; revision: string }>();

  async function loadTheme() {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const file = await invoke<DesktopThemeFile>("read_desktop_theme", { id });
      if (!file.theme) throw new Error("此 ID 尚未保存主题。");
      setName(file.theme.name);
      setPalettes({
        light: file.theme.light.palette,
        dark: file.theme.dark.palette,
      });
      setLoaded({ id, revision: file.revision });
      setNotice(`已载入 ${file.theme.name}`);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel title="桌面主题设计">
      <form
        className="op-stack"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!source) return;
          setBusy(true);
          setError("");
          setNotice("");
          try {
            const plugins = source.config?.plugins;
            if (plugins !== undefined && !Array.isArray(plugins))
              throw new Error("全局 plugins 配置须为数组");
            if (
              ![palettes.light, palettes.dark].every((palette) =>
                Object.values(palette).every((color) =>
                  /^#[\da-f]{6}$/i.test(color),
                ),
              )
            ) {
              throw new Error("请检查浅色和深色配色，颜色须为六位十六进制值。");
            }
            if (!name.trim()) throw new Error("请输入主题名称。");
            const file = await invoke<DesktopThemeFile>("read_desktop_theme", {
              id,
            });
            if (
              file.theme &&
              (loaded?.id !== id || loaded.revision !== file.revision)
            ) {
              throw new Error(
                "此 ID 已有主题，请先载入现有主题，或换一个 ID 保存。",
              );
            }
            const theme = {
              ...file.theme,
              $schema: "https://opencode.ai/desktop-theme.json",
              id,
              name: name.trim(),
              light: { ...file.theme?.light, palette: palettes.light },
              dark: { ...file.theme?.dark, palette: palettes.dark },
            };
            const plugin = file.package;
            async function saveTheme() {
              await invoke<string>("install_desktop_theme", {
                theme,
                revision: file.revision,
              });
              const saved = await invoke<DesktopThemeFile>(
                "read_desktop_theme",
                { id },
              );
              setLoaded({ id, revision: saved.revision });
            }
            if (
              Array.isArray(plugins) &&
              plugins.some(
                (entry) => entry === plugin || object(entry).package === plugin,
              )
            ) {
              await saveTheme();
              setNotice(
                "主题文件已更新，可在 OpenCode Desktop 外观设置中选择。",
              );
            } else {
              await queue(
                source,
                [
                  {
                    path: ["plugins"],
                    value: [...(plugins ?? []), { package: plugin }],
                  },
                ],
                `启用桌面主题 ${name}`,
                {
                  beforeApply: saveTheme,
                  warnings: [
                    "应用后在 OpenCode Desktop 的外观设置中选择主题。",
                  ],
                },
              );
            }
          } catch (error) {
            setError(String(error));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="op-grid two">
          <Field label="主题名称">
            <input
              value={name}
              required
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="主题 ID">
            <input
              value={id}
              pattern="[a-zA-Z0-9_-]+"
              required
              onChange={(e) => {
                setId(e.target.value);
                setLoaded(undefined);
                setNotice("");
              }}
            />
          </Field>
        </div>
        <div className="op-actions" aria-label="桌面主题预设">
          <Button
            type="button"
            variant="neutral"
            disabled={busy || !/^[\da-z_-]+$/i.test(id)}
            onClick={() => void loadTheme()}
          >
            载入现有主题
          </Button>
          {Object.entries(palettesByName).map(([preset, palette]) => (
            <Button
              type="button"
              variant="outline"
              key={preset}
              onClick={() => setPalettes(palette)}
            >
              {preset}
            </Button>
          ))}
        </div>
        <div className="op-grid two">
          <ColorPreview palette={palettes.light} label="浅色预览" />
          <ColorPreview palette={palettes.dark} label="深色预览" />
        </div>
        <div className="op-tabs" aria-label="正在编辑的配色">
          {(["light", "dark"] as const).map((item) => (
            <button
              type="button"
              key={item}
              className={mode === item ? "selected" : ""}
              aria-pressed={mode === item}
              onClick={() => setMode(item)}
            >
              编辑{item === "light" ? "浅色" : "深色"}
            </button>
          ))}
        </div>
        <div className="op-palette-grid">
          {(Object.keys(tokens) as (keyof Palette)[]).map((token) => (
            <ColorField
              key={token}
              label={tokens[token]}
              value={palettes[mode][token]}
              change={(color) => {
                setPalettes((previous) => ({
                  ...previous,
                  [mode]: { ...previous[mode], [token]: color },
                }));
              }}
            />
          ))}
        </div>
        <Button type="submit" disabled={!source || !enabled || busy}>
          {busy ? "正在处理…" : "保存主题"}
        </Button>
        <ErrorText error={error} />
        {notice && (
          <p className="op-notice" role="status">
            {notice}
          </p>
        )}
      </form>
    </Panel>
  );
}

function CliTheme({
  context,
  scope,
  enabled,
  refresh,
}: {
  context: Context;
  scope: string;
  enabled: boolean;
  refresh: () => Promise<void>;
}) {
  const [id, setId] = useState("pine-terminal");
  const [accents, setAccents] = useState({
    light: light.primary,
    dark: dark.primary,
  });
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  return (
    <Panel title="CLI 主题设计">
      <form
        className="op-stack"
        onSubmit={async (event) => {
          event.preventDefault();
          setStatus("");
          setError("");
          try {
            const existing = await invoke<{
              revision: string;
              content: string | null;
            }>("read_definition", { context, scope, kind: "themes", name: id });
            if (existing.content !== null && !overwrite)
              throw new Error("同名主题已存在，请启用覆盖或换一个名称");
            const theme = structuredClone(cliThemeTemplate);
            for (const mode of ["light", "dark"] as const) {
              const hue = theme[mode].hue as unknown as {
                accent: Record<string, string>;
                blue: Record<string, string>;
              };
              hue.accent = {
                ...hue.blue,
                "400": accents[mode],
                "500": accents[mode],
              };
            }
            await invoke("write_definition", {
              edit: {
                context,
                scope,
                kind: "themes",
                name: id,
                revision: existing.revision,
                content: `${printable(theme)}\n`,
              },
            });
            setStatus(`已保存 ${id}，可在 CLI 主题选择中应用`);
            await refresh();
          } catch (error) {
            setError(String(error));
          }
        }}
      >
        <Field label="主题名称">
          <input
            required
            value={id}
            pattern="[a-zA-Z0-9_-]+"
            onChange={(e) => setId(e.target.value)}
          />
        </Field>
        <div className="op-grid two">
          <ColorPreview
            palette={{ ...light, primary: accents.light }}
            label="浅色预览"
          />
          <ColorPreview
            palette={{ ...dark, primary: accents.dark }}
            label="深色预览"
          />
        </div>
        <div className="op-actions" aria-label="CLI 强调色预设">
          {Object.entries(palettesByName).map(([preset, palette]) => (
            <Button
              type="button"
              variant="outline"
              key={preset}
              onClick={() =>
                setAccents({
                  light: palette.light.primary,
                  dark: palette.dark.primary,
                })
              }
            >
              {preset}
            </Button>
          ))}
        </div>
        <div className="op-palette-grid">
          <ColorField
            label="浅色强调色"
            value={accents.light}
            change={(value) => setAccents({ ...accents, light: value })}
          />
          <ColorField
            label="深色强调色"
            value={accents.dark}
            change={(value) => setAccents({ ...accents, dark: value })}
          />
        </div>
        <label className="op-inline">
          <input
            type="checkbox"
            checked={overwrite}
            onChange={(e) => setOverwrite(e.target.checked)}
          />
          覆盖同名主题
        </label>
        <Button type="submit" disabled={!enabled}>
          保存 CLI 主题
        </Button>
        {status && <p role="status">{status}</p>}
        <ErrorText error={error} />
      </form>
    </Panel>
  );
}
