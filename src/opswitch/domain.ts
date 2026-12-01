export type Config = Record<string, unknown>;
export type Source = {
  id: string;
  kind: "global" | "explicit" | "project" | "inline" | "managed" | "cli";
  exists: boolean;
  editable: boolean;
  revision: string;
  config: Config | null;
  error: string | null;
};
export type Context = { project: string | null };
export type Change = { path: string[]; value?: unknown; remove?: boolean };
export type Edit = {
  context: Context;
  id: string;
  revision: string;
  changes: Change[];
  raw?: string;
};
export type Preview = {
  before: string | null;
  after: string;
  revision: string;
};

export function object(value: unknown): Config {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Config)
    : {};
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function printable(value: unknown) {
  return JSON.stringify(value, null, 2) ?? "";
}

export function decodeObject(source: string) {
  const value = JSON.parse(source);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("请输入 JSON 对象");
  return value as Config;
}

export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        /key|token|secret|password|authorization|credential|cookie|headers/i.test(
          key,
        ) &&
        typeof child === "string" &&
        !/^\{(?:env|file):/.test(child)
          ? "••••••"
          : redact(child),
      ]),
    );
  }
  return value;
}

export function chooseTarget(sources: Source[], scope: "global" | "project") {
  const choices = sources.filter(
    (source) => source.kind === scope && source.editable,
  );
  if (scope === "global")
    return (
      [...choices].reverse().find((source) => source.exists) ??
      choices[choices.length - 1]
    );
  const projectFiles = choices.slice(-2).reverse();
  return projectFiles.find((source) => source.exists) ?? projectFiles[0];
}

export function defaultModel(sources: Source[]) {
  for (const source of [...sources].reverse()) {
    if (source.kind === "cli") continue;
    const model = source.config?.model;
    if (text(model)) return { source, model: text(model).split("#")[0] };
    const structured = object(model);
    if (text(structured.providerID) && text(structured.model)) {
      return { source, model: `${structured.providerID}/${structured.model}` };
    }
  }
  return undefined;
}

export type Entry = {
  source: Source;
  key: string[];
  id: string;
  value: Config;
  legacy: boolean;
};

export function entries(
  sources: Source[],
  kind: "provider" | "mcp" | "agent" | "command",
) {
  const rows: Entry[] = [];
  for (const source of sources) {
    if (!source.config || source.kind === "cli") continue;
    const legacy = object(source.config[kind]);
    const base = kind === "mcp" ? ["mcp", "servers"] : [`${kind}s`];
    const native =
      kind === "mcp" ? object(legacy.servers) : object(source.config[base[0]]);
    for (const [id, value] of Object.entries(legacy)) {
      if (kind === "mcp" && (id === "servers" || id === "timeout")) continue;
      if (value && typeof value === "object" && !Array.isArray(value))
        rows.push({
          source,
          id,
          value: object(value),
          legacy: true,
          key: [kind, id],
        });
    }
    for (const [id, value] of Object.entries(native)) {
      if (value && typeof value === "object" && !Array.isArray(value))
        rows.push({
          source,
          id,
          value: object(value),
          legacy: false,
          key: [...base, id],
        });
    }
  }
  return rows;
}

export function migration(entry: Entry) {
  const input = { ...entry.value };
  const kind = entry.key[0];
  const warnings: string[] = [];
  let value: Config;
  if (kind === "mcp") {
    const { enabled, timeout, oauth, ...rest } = input;
    const { clientId, clientSecret, callbackPort, redirectUri, ...oauthRest } =
      object(oauth);
    if (rest.type !== "local" && rest.type !== "remote")
      throw new Error("旧条目没有可转换的 MCP 类型");
    value = {
      ...rest,
      ...(typeof enabled === "boolean" && { disabled: !enabled }),
      ...(typeof timeout === "number" && {
        timeout: { catalog: timeout, execution: timeout },
      }),
      ...(oauth !== undefined && {
        oauth:
          oauth === false
            ? false
            : {
                ...oauthRest,
                client_id: clientId,
                client_secret: clientSecret,
                callback_port: callbackPort,
                redirect_uri: redirectUri,
              },
      }),
    };
  } else if (kind === "provider") {
    if (
      ["azure-cognitive-services", "google-vertex-anthropic"].includes(entry.id)
    )
      throw new Error("此旧供应商 ID 还需要迁移模型引用，请先手动处理");
    const { npm, api, options, models, id, whitelist, blacklist, ...rest } =
      input;
    const { headers, setCacheKey, ...settings } = object(options);
    if (id !== undefined || whitelist !== undefined || blacklist !== undefined)
      warnings.push("旧字段 id、whitelist、blacklist 在 V2 不受支持。");
    if (
      Object.keys(settings).some(
        (key) => !["baseURL", "apiKey", "timeout"].includes(key),
      )
    )
      warnings.push("请确认供应商自定义 options 应写入 settings 还是 body。");
    value = {
      ...rest,
      ...(text(npm) && {
        package: text(npm).startsWith("@ai-sdk/") ? `aisdk:${npm}` : npm,
      }),
      settings: { ...(text(api) && { baseURL: api }), ...settings },
      ...(headers !== undefined && { headers }),
      ...(typeof setCacheKey === "boolean" && {
        compatibility: {
          ...object(rest.compatibility),
          supportsPromptCacheKey: setCacheKey,
        },
      }),
      ...(models !== undefined && {
        models: Object.fromEntries(
          Object.entries(object(models)).map(([name, model]) => [
            name,
            migrateModel(object(model), warnings),
          ]),
        ),
      }),
    };
  } else {
    const {
      prompt,
      permission,
      tools,
      disable,
      maxSteps,
      variant,
      subtask,
      model,
      ...rest
    } = input;
    if (permission !== undefined || tools !== undefined)
      throw new Error(
        "此条目包含 V1 权限或工具规则，请在原始配置中迁移这些规则",
      );
    if (
      rest.temperature !== undefined ||
      rest.top_p !== undefined ||
      rest.options !== undefined
    )
      throw new Error("此条目包含旧版采样选项，请先移至模型变体");
    value = {
      ...rest,
      ...(model !== undefined && {
        model: text(variant) && text(model) ? `${model}#${variant}` : model,
      }),
      ...(prompt !== undefined && { system: prompt }),
      ...(disable !== undefined && { disabled: disable }),
      ...(maxSteps !== undefined && { steps: maxSteps }),
      ...(subtask !== undefined && { subagent: subtask }),
    };
  }
  const native =
    kind === "mcp" ? ["mcp", "servers", entry.id] : [`${kind}s`, entry.id];
  const existing = native.reduce<unknown>(
    (record, part) => object(record)[part],
    entry.source.config,
  );
  if (existing !== undefined)
    throw new Error("同一文件已有同名 V2 条目，请先处理合并冲突");
  return {
    changes: [
      { path: entry.key, remove: true },
      { path: native, value },
    ] as Change[],
    warnings,
  };
}

function migrateModel(input: Config, warnings: string[]): Config {
  const {
    id,
    tool_call,
    modalities,
    options,
    variants,
    cost,
    status,
    release_date,
    attachment,
    reasoning,
    temperature,
    experimental,
    interleaved,
    ...rest
  } = input;
  if (
    [release_date, attachment, reasoning, temperature, experimental].some(
      (field) => field !== undefined,
    ) ||
    typeof interleaved === "boolean"
  ) {
    if (!warnings.includes("模型包含 V2 不支持的旧字段，转换时略去。"))
      warnings.push("模型包含 V2 不支持的旧字段，转换时略去。");
  }
  const { cache_read, cache_write, ...costRest } = object(cost);
  const { input: mediaInput, output: mediaOutput } = object(modalities);
  const overrides = Object.entries(object(variants)).map(([id, variant]) => {
    const { disabled, ...settings } = object(variant);
    return { id, disabled, settings };
  });
  if (options !== undefined || overrides.length > 0) {
    if (
      !warnings.includes(
        "请检查模型选项和变体是否需要从 settings 调整到 body。",
      )
    )
      warnings.push("请检查模型选项和变体是否需要从 settings 调整到 body。");
  }
  return {
    ...rest,
    ...(typeof interleaved === "object" && { interleaved }),
    ...(id !== undefined && { modelID: id }),
    ...(tool_call !== undefined ||
    mediaInput !== undefined ||
    mediaOutput !== undefined
      ? {
          capabilities: {
            ...object(rest.capabilities),
            tools: tool_call,
            input: mediaInput,
            output: mediaOutput,
          },
        }
      : {}),
    ...(status === "deprecated" && { disabled: true }),
    ...(options !== undefined && { settings: options }),
    ...(variants !== undefined && { variants: overrides }),
    ...(cost !== undefined && {
      cost: {
        ...costRest,
        ...(cache_read !== undefined || cache_write !== undefined
          ? { cache: { read: cache_read, write: cache_write } }
          : {}),
      },
    }),
  };
}
