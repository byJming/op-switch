import { describe, expect, it } from "vitest";
import { defaultModel, entries, migration, type Source } from "./domain";
import {
  defaults,
  fastBody,
  matchModel,
  modelDraft,
  modelPreferences,
  providerProtocol,
  reasoningVariants,
  requestEffort,
  toggleReasoningVariant,
  updateRequestEffort,
} from "./models";

function source(
  config: Source["config"],
  kind: Source["kind"] = "global",
): Source {
  return {
    id: kind,
    kind,
    config,
    editable: true,
    exists: true,
    revision: "test",
    error: null,
  };
}

describe("model defaults", () => {
  it("preselects high for new unknown models without forcing it on unqualified requests", () => {
    for (const protocol of ["chat", "responses"] as const) {
      const { config, known } = modelDraft("corp/special", defaults, protocol);
      expect(known).toBe(false);
      expect(config.limit).toEqual({ context: 400000, output: 128000 });
      expect(config.variants).toEqual([
        { id: "high", settings: { reasoningEffort: "high" } },
      ]);
      expect(config.settings).toBeUndefined();
    }
    expect(
      modelDraft("corp/special", { ...defaults, unknownVariant: "" }, "chat")
        .config.variants,
    ).toBeUndefined();
    expect(
      modelDraft("corp/special", defaults, "anthropic").config.variants,
    ).toBeUndefined();
  });

  it("updates previously saved defaults and retains custom model preferences", () => {
    expect(
      modelPreferences({
        unknownContext: 32768,
        unknownOutput: 8192,
        knownPercent: 80,
      }),
    ).toMatchObject({
      unknownContext: 400000,
      unknownOutput: 128000,
      unknownVariant: "high",
      knownPercent: 80,
    });
    expect(
      modelPreferences({
        unknownContext: 60000,
        unknownOutput: 8192,
        unknownEffort: "max",
      }),
    ).toMatchObject({
      unknownContext: 60000,
      unknownOutput: 8192,
      unknownEffort: "max",
      unknownVariant: "high",
    });
    expect(
      modelPreferences({
        unknownContext: 32768,
        unknownOutput: 8192,
        unknownVariant: "",
      }),
    ).toMatchObject({
      unknownContext: 32768,
      unknownOutput: 8192,
      unknownVariant: "",
    });
  });

  it("recognizes bundled models offline and keeps their model-specific limits and efforts", () => {
    const qwen = modelDraft("alibaba/qwen3.8-max", defaults, "chat");
    expect(qwen.known).toBe(true);
    expect(qwen.config.limit).toEqual({ context: 1000000, output: 131072 });
    expect(qwen.config.variants?.map(({ id }) => id)).toEqual([
      "low",
      "medium",
      "xhigh",
    ]);
    const haiku = modelDraft("claude-haiku-4-5", defaults, "anthropic");
    expect(haiku.known).toBe(true);
    expect(haiku.config.limit).toEqual({ context: 200000, output: 64000 });
    expect(haiku.config.variants).toBeUndefined();
  });

  it("prefers a matching live provider for bundled model IDs and keeps unrelated collisions ambiguous", () => {
    const official = {
      id: "qwen3.8-max",
      name: "Qwen3.8 Max",
      provider: "alibaba",
      context: 900000,
      output: 131072,
    };
    const gateway = { ...official, provider: "mirror", context: 800000 };
    expect(matchModel(official.id, [gateway, official])).toEqual(official);
    expect(
      matchModel(official.id, [gateway, official], "api.mirror.example"),
    ).toEqual(gateway);
    expect(
      matchModel(
        "ambiguous",
        [official, gateway].map((model) => ({ ...model, id: "ambiguous" })),
      ),
    ).toBeUndefined();
  });
  it("reads both generations of reasoning variants and preserves unrelated variant fields", () => {
    const legacy = {
      xhigh: { reasoningEffort: "xhigh", reasoningSummary: "auto" },
    };
    const native = [
      {
        id: "deep",
        settings: { reasoningEffort: "xhigh" },
        body: { store: false },
      },
    ];
    expect(
      reasoningVariants(legacy).map(([id, value]) => [
        id,
        requestEffort(value),
      ]),
    ).toEqual([["xhigh", "xhigh"]]);
    expect(
      reasoningVariants(native).map(([id, value]) => [
        id,
        requestEffort(value),
      ]),
    ).toEqual([["deep", "xhigh"]]);
    expect(toggleReasoningVariant(legacy, "max", true, true)).toEqual({
      ...legacy,
      max: { reasoningEffort: "max" },
    });
    const added = toggleReasoningVariant(native, "high", true, false);
    expect(added).toEqual([
      ...native,
      { id: "high", settings: { reasoningEffort: "high" } },
    ]);
    expect(toggleReasoningVariant(added, "high", false, false)).toEqual(native);
  });

  it("edits the existing reasoning request parameter in place", () => {
    const model = {
      body: { store: false, reasoning: { effort: "high", summary: "auto" } },
    };
    expect(requestEffort(model)).toBe("high");
    expect(updateRequestEffort(model, "max", false)).toEqual({
      body: { store: false, reasoning: { effort: "max", summary: "auto" } },
    });
    expect(requestEffort({ options: { reasoningEffort: "high" } })).toBe(
      "high",
    );
  });
  it("edits the model request tier while keeping its other body options", () => {
    const original = { store: false, service_tier: "flex" };
    expect(providerProtocol("aisdk:@ai-sdk/openai")).toBe("responses");
    expect(fastBody(original, true, false)).toEqual({
      store: false,
      service_tier: "priority",
    });
    expect(
      fastBody({ store: false, service_tier: "priority" }, false, false),
    ).toEqual({ store: false });
    expect(fastBody({}, false, true)).toEqual({ service_tier: "default" });
    expect(fastBody(original, false, false)).toEqual(original);
  });
  it("uses alias metadata and leaves the upstream model ID intact", () => {
    const draft = modelDraft(
      "gpt-6.2 sol",
      { ...defaults, knownPercent: 50, knownEffort: "xhigh" },
      "responses",
    );
    expect(draft.known).toBe(true);
    expect(draft.config.modelID).toBe("gpt-6.2 sol");
    expect(draft.config.limit).toEqual({
      context: 525000,
      input: 397000,
      output: 128000,
    });
    expect(draft.config.settings?.reasoningEffort).toBe("xhigh");
  });

  it("uses separate limits and honors an explicitly selected unknown-model effort on compatible protocols", () => {
    const draft = modelDraft(
      "corp/special",
      {
        ...defaults,
        unknownContext: 60000,
        unknownOutput: 10000,
        unknownEffort: "max",
      },
      "chat",
    );
    expect(draft.known).toBe(false);
    expect(draft.config.limit).toEqual({ context: 60000, output: 10000 });
    expect(draft.config.settings?.reasoningEffort).toBe("max");
    expect(draft.effortSuggestion).toBe("");
    expect(
      modelDraft(
        "corp/special",
        { ...defaults, unknownEffort: "max" },
        "anthropic",
      ).config.settings,
    ).toBeUndefined();
  });
});

describe("config sources and migration", () => {
  it("uses the highest valid declaration and excludes cli.json", () => {
    const config = source(
      { model: { providerID: "openrouter", model: "org/model" } },
      "project",
    );
    expect(
      defaultModel([
        source({ model: "first/default" }),
        config,
        source({ model: "cli/default" }, "cli"),
      ]),
    ).toMatchObject({ model: "openrouter/org/model", source: config });
  });

  it("migrates a legacy MCP item without treating V2 settings as servers", () => {
    const config = source({
      mcp: {
        timeout: { catalog: 100 },
        old: {
          type: "remote",
          url: "https://example.com/mcp",
          enabled: false,
          timeout: 200,
          oauth: { clientId: "client" },
        },
        servers: { other: { type: "local", command: ["node", "server"] } },
      },
    });
    const items = entries([config], "mcp");
    expect(items.map((entry) => entry.id)).toEqual(["old", "other"]);
    expect(migration(items[0]).changes).toMatchObject([
      { path: ["mcp", "old"], remove: true },
      {
        path: ["mcp", "servers", "old"],
        value: {
          type: "remote",
          disabled: true,
          timeout: { catalog: 200, execution: 200 },
          oauth: { client_id: "client" },
        },
      },
    ]);
  });

  it("rejects a migration that would overwrite a native entry", () => {
    const config = source({
      provider: { shared: { npm: "@ai-sdk/openai-compatible" } },
      providers: { shared: { settings: { baseURL: "https://example.com" } } },
    });
    expect(() => migration(entries([config], "provider")[0])).toThrow(
      "同名 V2 条目",
    );
  });
});
