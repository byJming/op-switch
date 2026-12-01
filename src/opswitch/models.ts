import { object, text, type Config } from "./domain";
import { featured } from "./offlineModels";

export type Protocol = "chat" | "responses" | "anthropic";
export type Preference = {
  knownPercent: number;
  knownCap: number;
  knownEffort: string;
  unknownContext: number;
  unknownOutput: number;
  unknownEffort: string;
  unknownVariant: string;
};

export const defaults: Preference = {
  knownPercent: 100,
  knownCap: 0,
  knownEffort: "",
  unknownContext: 400000,
  unknownOutput: 128000,
  unknownEffort: "",
  unknownVariant: "high",
};

export function modelPreferences(saved: Partial<Preference>): Preference {
  const preferences = { ...defaults, ...saved };
  // Older versions also persisted their built-in limits when saving unrelated preferences.
  if (
    saved.unknownVariant === undefined &&
    saved.unknownContext === 32768 &&
    saved.unknownOutput === 8192
  ) {
    preferences.unknownContext = defaults.unknownContext;
    preferences.unknownOutput = defaults.unknownOutput;
  }
  return validPreferences(preferences) ? preferences : defaults;
}

const gptEfforts = ["low", "medium", "high", "xhigh", "max"];
export const effortOptions = ["none", "minimal", ...gptEfforts];

export function requestEffort(value: Config) {
  const body = object(value.body);
  return (
    text(object(body.reasoning).effort) ||
    text(body.reasoning_effort) ||
    text(object(value.settings).reasoningEffort) ||
    text(object(value.options).reasoningEffort) ||
    text(value.reasoningEffort)
  );
}

export function reasoningVariants(value: unknown) {
  return Array.isArray(value)
    ? value.map(
        (variant) => [text(object(variant).id), object(variant)] as const,
      )
    : Object.entries(object(value)).map(
        ([id, variant]) => [id, object(variant)] as const,
      );
}

export function updateRequestEffort(
  model: Config,
  effort: string,
  legacy: boolean,
) {
  const body = object(model.body);
  const reasoning = object(body.reasoning);
  const settingsKey = legacy ? "options" : "settings";
  const set = (value: Config, key: string) => {
    const next = { ...value };
    if (effort) next[key] = effort;
    else delete next[key];
    return next;
  };
  if ("effort" in reasoning)
    return { ...model, body: { ...body, reasoning: set(reasoning, "effort") } };
  if ("reasoning_effort" in body)
    return { ...model, body: set(body, "reasoning_effort") };
  if ("reasoningEffort" in model) return set(model, "reasoningEffort");
  return {
    ...model,
    [settingsKey]: set(object(model[settingsKey]), "reasoningEffort"),
  };
}

export function toggleReasoningVariant(
  value: unknown,
  effort: string,
  checked: boolean,
  legacy: boolean,
) {
  if (legacy) {
    const variants = { ...object(value) };
    if (checked) variants[effort] ??= { reasoningEffort: effort };
    else delete variants[effort];
    return variants;
  }
  const variants: unknown[] = Array.isArray(value) ? value : [];
  return checked
    ? [...variants, { id: effort, settings: { reasoningEffort: effort } }]
    : variants.filter((variant) => object(variant).id !== effort);
}

export type Model = {
  id: string;
  name: string;
  context: number;
  output: number;
  input?: number | null;
  efforts?: string[] | null;
  provider?: string;
  canonical?: string | null;
  apis?: string[] | null;
};
export const packages: Record<Protocol, string> = {
  chat: "@opencode/ai/providers/openai-compatible",
  responses: "@opencode/ai/providers/openai-compatible/responses",
  anthropic: "@opencode/ai/providers/anthropic-compatible",
};

export function providerProtocol(value: unknown): Protocol | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.replace(/^aisdk:/, "");
  if (
    name === "@ai-sdk/openai" ||
    name === "@opencode/ai/providers/openai" ||
    name.endsWith("/responses")
  )
    return "responses";
  if (
    name === "@ai-sdk/anthropic" ||
    name.startsWith("@opencode/ai/providers/anthropic")
  )
    return "anthropic";
  if (
    name.includes("openai-compatible") ||
    name === "@opencode/ai/providers/openai/chat"
  )
    return "chat";
  return undefined;
}

export function fastBody(
  body: Config,
  enabled: boolean,
  inherited: boolean,
): Config {
  const result = { ...body };
  if (enabled) result.service_tier = "priority";
  else if (inherited) result.service_tier = "default";
  else if (result.service_tier === "priority") delete result.service_tier;
  return result;
}

export function normalizeModel(id: string) {
  return id
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_.-]+/g, "-")
    .trim();
}

export function modelMatchKey(id: string) {
  return normalizeModel(id).replace(/^-|-$/g, "");
}

export function matchModel(id: string, catalog: Model[] = [], host = "") {
  const alias = modelMatchKey(id);
  const matches = catalog.filter((model) =>
    [model.id, model.name, `${model.provider}/${model.id}`].some(
      (name) => modelMatchKey(name) === alias,
    ),
  );
  const exact = matches.filter(
    (model) => model.id === id || `${model.provider}/${model.id}` === id,
  );
  const candidates = exact.length ? exact : matches;
  const fromHost = candidates.find(
    (model) => model.provider && host.split(".").includes(model.provider),
  );
  if (fromHost) return fromHost;
  const canonical = [
    ...new Set(
      candidates.map(
        (model) => model.canonical ?? `${model.provider}/${model.id}`,
      ),
    ),
  ];
  if (canonical.length === 1)
    return (
      candidates.find(
        (model) => `${model.provider}/${model.id}` === canonical[0],
      ) ?? candidates[0]
    );
  const fallback = featured.filter((model) =>
    [model.id, model.name, `${model.provider}/${model.id}`].some(
      (name) => modelMatchKey(name) === alias,
    ),
  );
  if (fallback.length !== 1) return undefined;
  const bundled = fallback[0];
  if (
    canonical.length > 1 &&
    ![bundled.id, `${bundled.provider}/${bundled.id}`].includes(id)
  )
    return undefined;
  return (
    candidates.find(
      (candidate) =>
        candidate.provider === bundled.provider && candidate.id === bundled.id,
    ) ?? bundled
  );
}

export function modelDraft(
  id: string,
  preferences: Preference,
  protocol: Protocol,
  catalog: Model[] = [],
  host = "",
) {
  const model = matchModel(id, catalog, host);
  const context = model
    ? Math.min(
        Math.floor((model.context * preferences.knownPercent) / 100),
        preferences.knownCap || model.context,
      )
    : preferences.unknownContext;
  const output = Math.min(
    model?.output ?? preferences.unknownOutput,
    Math.max(1, Math.floor(context / 2)),
  );
  const api = protocol === "chat" ? "chat-completions" : protocol;
  const supportsEffort =
    protocol !== "anthropic" && (!model?.apis || model.apis.includes(api));
  const efforts = supportsEffort
    ? (model?.efforts ?? []).filter((effort) => gptEfforts.includes(effort))
    : [];
  const variants =
    !model &&
    supportsEffort &&
    effortOptions.includes(preferences.unknownVariant)
      ? [preferences.unknownVariant]
      : efforts;
  const requested = model ? preferences.knownEffort : preferences.unknownEffort;
  const applyEffort =
    efforts.includes(requested) ||
    (!model && supportsEffort && gptEfforts.includes(requested));
  return {
    config: {
      modelID: id,
      ...(model && { name: model.name }),
      limit: {
        context,
        output,
        ...(model?.input && { input: Math.min(model.input, context - output) }),
      },
      ...(variants.length > 0 && {
        variants: variants.map((effort) => ({
          id: effort,
          settings: { reasoningEffort: effort },
        })),
      }),
      ...(applyEffort && {
        settings: { reasoningEffort: requested },
      }),
    } satisfies Config,
    known: !!model,
    effortSuggestion: requested && !applyEffort ? requested : "",
  };
}

export function validPreferences(prefs: Preference) {
  const positiveInteger = (value: number) =>
    Number.isSafeInteger(value) && value > 0;
  return (
    positiveInteger(prefs.knownPercent) &&
    prefs.knownPercent <= 100 &&
    (prefs.knownCap === 0 ||
      (positiveInteger(prefs.knownCap) && prefs.knownCap >= 256)) &&
    positiveInteger(prefs.unknownContext) &&
    prefs.unknownContext >= 256 &&
    positiveInteger(prefs.unknownOutput) &&
    prefs.unknownOutput < prefs.unknownContext &&
    (prefs.unknownVariant === "" ||
      effortOptions.includes(prefs.unknownVariant)) &&
    [prefs.knownEffort, prefs.unknownEffort].every(
      (effort) => effort === "" || gptEfforts.includes(effort),
    )
  );
}
