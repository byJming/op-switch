import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Plus, RefreshCw, Trash2, Zap } from "lucide-react";
import { object, text, type Change, type Config, type Entry } from "./domain";
import {
  effortOptions,
  fastBody,
  modelDraft,
  packages,
  providerProtocol,
  reasoningVariants,
  requestEffort,
  toggleReasoningVariant,
  updateRequestEffort,
  type Preference,
} from "./models";
import type { Queue } from "./Resources";
import { Button, ErrorText, Field, httpUrl } from "./ui";
import { useModelCatalog } from "./useModelCatalog";
import { EffortChoices, ModelPicker } from "./ModelPicker";

function field(source: Config, key: string, value: unknown) {
  const result = { ...source };
  if (value === "" || value === undefined) delete result[key];
  else result[key] = value;
  return result;
}

export function ProviderEditor({
  entry,
  initialModel,
  preferences,
  queue,
  close,
}: {
  entry: Entry;
  initialModel?: string;
  preferences: Preference;
  queue: Queue;
  close: () => void;
}) {
  const [details, setDetails] = useState(entry.value);
  const [models, setModels] = useState(() => object(entry.value.models));
  const [selected, setSelected] = useState(
    initialModel ?? Object.keys(models)[0] ?? "",
  );
  const [modelSearch, setModelSearch] = useState("");
  const [adding, setAdding] = useState(Object.keys(models).length === 0);
  const [modelId, setModelId] = useState("");
  const [remoteIds, setRemoteIds] = useState<string[] | null>(null);
  const [makeDefault, setMakeDefault] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const catalog = useModelCatalog();
  const settingsKey = entry.legacy ? "options" : "settings";
  const packageKey = entry.legacy ? "npm" : "package";
  const idKey = entry.legacy ? "id" : "modelID";
  const connection = object(details[settingsKey]);
  const endpoint =
    text(connection.baseURL) || (entry.legacy ? text(details.api) : "");
  const packageName = text(details[packageKey]);
  const protocol = providerProtocol(packageName);
  const model = object(models[selected]);
  const limit = object(model.limit);
  const modelSettings = object(model[settingsKey]);
  const effort = requestEffort(model);
  const inheritedEffort = requestEffort(details);
  const variants = reasoningVariants(model.variants);
  const namedVariants = variants.filter(
    ([id]) => id && !effortOptions.includes(id),
  );
  const selectedEfforts = new Map(
    variants.map(([id, value]) => [id, requestEffort(value)]),
  );
  const configuredEfforts = object(object(model.capabilities).reasoning).effort;
  const modelIds = Object.keys(models);
  const visibleModels = modelIds.filter((id) =>
    `${id} ${text(object(models[id]).name)}`
      .toLowerCase()
      .includes(modelSearch.trim().toLowerCase()),
  );
  const packageOptions = entry.legacy
    ? ["@ai-sdk/openai", "@ai-sdk/openai-compatible", "@ai-sdk/anthropic"]
    : Object.values(packages);
  const inheritedFast =
    object(details.body).service_tier === "priority" ||
    connection.serviceTier === "priority";
  const tier = object(model.body).service_tier ?? modelSettings.serviceTier;
  const fast = tier === "priority" || (tier === undefined && inheritedFast);
  const showFast =
    !entry.legacy &&
    (protocol === "responses" ||
      protocol === "chat" ||
      tier === "priority" ||
      inheritedFast);

  function updateModel(value: Config) {
    setModels((previous) => ({ ...previous, [selected]: value }));
  }

  function automatic(id: string) {
    let host = "";
    try {
      host = new URL(endpoint).hostname;
    } catch {
      /* Catalog defaults are also available offline. */
    }
    return modelDraft(
      id,
      preferences,
      protocol ?? "chat",
      catalog.byId(id),
      host,
    );
  }

  function addModel(input: string) {
    const id = input.trim();
    if (
      !id ||
      id.includes("#") ||
      Object.prototype.hasOwnProperty.call(models, id)
    ) {
      setError("请输入未添加且不含 # 的模型 ID");
      return;
    }
    const { modelID, settings, variants, ...base } = automatic(id).config;
    const value = entry.legacy
      ? {
          ...base,
          ...(settings && { options: settings }),
          ...(variants && {
            variants: Object.fromEntries(
              variants.map(({ id, settings }) => [id, settings]),
            ),
          }),
        }
      : { ...base, modelID, settings, variants };
    setModels((previous) => ({ ...previous, [id]: value }));
    setSelected(id);
    setAdding(false);
    setModelId("");
    setModelSearch("");
    setError("");
  }

  async function fetchModels() {
    setLoading(true);
    setError("");
    try {
      httpUrl(endpoint, " API 端点", true);
      const key = text(connection.apiKey);
      setRemoteIds(
        await invoke<string[]>("list_endpoint_models", {
          endpoint: {
            url: endpoint,
            key: /^\{(?:env|file):/.test(key) ? "" : key,
          },
        }),
      );
    } catch (error) {
      setError(String(error));
    } finally {
      setLoading(false);
    }
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      const originalEndpoint =
        text(object(entry.value[settingsKey]).baseURL) ||
        (entry.legacy ? text(entry.value.api) : "");
      if (
        endpoint &&
        endpoint !== originalEndpoint &&
        !/^\{(?:env|file):.+\}$/.test(endpoint)
      )
        httpUrl(endpoint, " API 端点", true);
      const changes: Change[] = [];
      for (const key of new Set([
        ...Object.keys(details),
        ...Object.keys(entry.value),
      ])) {
        if (key !== "models" && details[key] !== entry.value[key]) {
          changes.push(
            details[key] === undefined
              ? { path: [...entry.key, key], remove: true }
              : { path: [...entry.key, key], value: details[key] },
          );
        }
      }
      const original = object(entry.value.models);
      for (const id of new Set([
        ...Object.keys(models),
        ...Object.keys(original),
      ])) {
        if (models[id] === original[id]) continue;
        const path = [...entry.key, "models", id];
        if (!Object.prototype.hasOwnProperty.call(models, id)) {
          const configuredDefault = entry.source.config?.model;
          if (configuredDefault === `${entry.id}/${id}` && !makeDefault)
            throw new Error("请选择另一个默认模型后再移除当前默认模型");
          changes.push({ path, remove: true });
          continue;
        }
        const { input, output, context } = object(object(models[id]).limit);
        const valid = (value: unknown) =>
          value === undefined ||
          (typeof value === "number" &&
            Number.isSafeInteger(value) &&
            value > 0);
        if (
          ![context, input, output].every(valid) ||
          (typeof context === "number" &&
            ((typeof output === "number" && output >= context) ||
              (typeof input === "number" && input > context)))
        ) {
          throw new Error(
            `${id} 的令牌上限须为正整数。输出须小于上下文，输入须在上下文以内。`,
          );
        }
        changes.push({ path, value: models[id] });
      }
      if (
        makeDefault &&
        Object.prototype.hasOwnProperty.call(models, makeDefault)
      )
        changes.push({ path: ["model"], value: `${entry.id}/${makeDefault}` });
      if (changes.length) {
        await queue(entry.source, changes, `更新 ${entry.id}`, {
          onApplied: close,
        });
      } else {
        close();
      }
    } catch (error) {
      setError(String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      className="op-stack"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <details className="op-provider-connection">
        <summary>供应商连接</summary>
        <div className="op-grid two">
          <Field label="显示名称">
            <input
              value={text(details.name)}
              onChange={(event) =>
                setDetails(field(details, "name", event.target.value))
              }
            />
          </Field>
          <Field label="运行包">
            <select
              value={packageName}
              onChange={(event) =>
                setDetails(field(details, packageKey, event.target.value))
              }
            >
              <option value="">OpenCode 默认</option>
              {packageName && !packageOptions.includes(packageName) && (
                <option value={packageName}>{packageName}</option>
              )}
              {packageOptions.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </Field>
          <Field label="API 端点">
            <input
              value={endpoint}
              onChange={(event) => {
                const value = event.target.value;
                setRemoteIds(null);
                if (
                  entry.legacy &&
                  connection.baseURL === undefined &&
                  details.api !== undefined
                )
                  setDetails(field(details, "api", value));
                else
                  setDetails({
                    ...details,
                    [settingsKey]: field(connection, "baseURL", value),
                  });
              }}
            />
          </Field>
          <Field label="API Key">
            <input
              type="password"
              autoComplete="off"
              value={text(connection.apiKey)}
              onChange={(event) =>
                setDetails({
                  ...details,
                  [settingsKey]: field(
                    connection,
                    "apiKey",
                    event.target.value,
                  ),
                })
              }
            />
          </Field>
        </div>
      </details>

      <div className="op-model-workspace">
        <div className="op-stack op-edit-model-nav">
          {modelIds.length > 5 && (
            <input
              type="search"
              aria-label="搜索已配置模型"
              placeholder={`搜索 ${modelIds.length} 个模型`}
              value={modelSearch}
              onChange={(event) => setModelSearch(event.target.value)}
            />
          )}
          <nav aria-label="供应商模型" className="op-edit-model-list">
            {visibleModels.map((id) => (
              <Button
                key={id}
                type="button"
                variant={selected === id && !adding ? "outline" : "ghost"}
                onClick={() => {
                  setSelected(id);
                  setAdding(false);
                }}
                aria-pressed={selected === id && !adding}
                title={id}
              >
                <span>{text(object(models[id]).name) || id}</span>
              </Button>
            ))}
            {!visibleModels.length && modelSearch && (
              <small>没有匹配的模型</small>
            )}
          </nav>
          <Button
            type="button"
            variant="outline"
            onClick={() => setAdding(true)}
          >
            <Plus size={15} /> 添加模型
          </Button>
        </div>
        {adding ? (
          <div className="op-stack op-model-data">
            <Field label="模型 ID">
              <input
                value={modelId}
                onChange={(event) => setModelId(event.target.value)}
                placeholder="填入端点使用的模型 ID"
              />
            </Field>
            <div className="op-actions">
              <Button
                type="button"
                disabled={!modelId.trim()}
                onClick={() => addModel(modelId)}
              >
                自动配置并添加
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!endpoint || loading || protocol === "anthropic"}
                onClick={() => void fetchModels()}
              >
                <RefreshCw size={14} />
                {loading ? "正在读取" : "从端点读取"}
              </Button>
            </div>
            <ModelPicker
              key={remoteIds === null ? "public" : "remote"}
              ids={(remoteIds ?? catalog.suggested).filter(
                (id) =>
                  !Object.prototype.hasOwnProperty.call(models, id) &&
                  !id.includes("#"),
              )}
              label={remoteIds === null ? "公开模型目录" : "端点模型目录"}
              onSelect={addModel}
            />
          </div>
        ) : (
          <div className="op-stack op-model-data">
            <div className="op-actions op-model-toolbar">
              <strong>{selected}</strong>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const draft = automatic(
                    text(model[idKey]) || selected,
                  ).config;
                  updateModel({
                    ...model,
                    limit: { ...limit, ...draft.limit },
                  });
                }}
              >
                自动填充参数
              </Button>
            </div>
            <div className="op-grid two">
              <Field label="显示名称">
                <input
                  value={text(model.name)}
                  onChange={(event) =>
                    updateModel(field(model, "name", event.target.value))
                  }
                />
              </Field>
              <Field label="请求模型 ID">
                <input
                  value={text(model[idKey])}
                  placeholder={selected}
                  onChange={(event) =>
                    updateModel(field(model, idKey, event.target.value))
                  }
                />
              </Field>
            </div>
            <div className="op-grid three">
              {(
                [
                  ["context", "上下文"],
                  ["output", "最大输出"],
                  ["input", "最大输入"],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} label={label}>
                  <input
                    type="number"
                    min={1}
                    value={typeof limit[key] === "number" ? limit[key] : ""}
                    placeholder="自动"
                    onChange={(event) =>
                      updateModel(
                        field(
                          model,
                          "limit",
                          field(
                            limit,
                            key,
                            event.target.value === ""
                              ? undefined
                              : event.target.valueAsNumber,
                          ),
                        ),
                      )
                    }
                  />
                </Field>
              ))}
            </div>
            <div className="op-grid two">
              <Field label="未选档位时的思考强度">
                <select
                  value={effort}
                  onChange={(event) =>
                    updateModel(
                      updateRequestEffort(
                        model,
                        event.target.value,
                        entry.legacy,
                      ),
                    )
                  }
                >
                  <option value="">
                    {inheritedEffort
                      ? `继承供应商 · ${inheritedEffort}`
                      : "由端点决定"}
                  </option>
                  {[...new Set([...effortOptions, effort].filter(Boolean))].map(
                    (effort) => (
                      <option key={effort}>{effort}</option>
                    ),
                  )}
                </select>
              </Field>
              {showFast && (
                <label
                  className="op-fast-control"
                  title="需要供应商支持优先服务"
                >
                  <Zap size={15} />
                  <span>Fast 模式</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={fast}
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      const body = fastBody(
                        object(model.body),
                        enabled,
                        inheritedFast,
                      );
                      const updated = field(
                        model,
                        "body",
                        Object.keys(body).length ? body : undefined,
                      );
                      updateModel(
                        !enabled && modelSettings.serviceTier === "priority"
                          ? field(
                              updated,
                              "settings",
                              field(modelSettings, "serviceTier", undefined),
                            )
                          : updated,
                      );
                    }}
                  />
                </label>
              )}
            </div>
            <EffortChoices
              options={effortOptions}
              checked={(value) => selectedEfforts.has(value)}
              change={(value, checked) =>
                updateModel(
                  field(
                    model,
                    "variants",
                    toggleReasoningVariant(
                      model.variants,
                      value,
                      checked,
                      entry.legacy,
                    ),
                  ),
                )
              }
            />
            {(variants.length > 0 || Array.isArray(configuredEfforts)) && (
              <div className="op-actions op-variant-summary">
                {variants
                  .filter(([id]) => id)
                  .map(([id, value]) => (
                    <span className="op-chip" key={id}>
                      {id}
                      {requestEffort(value) && requestEffort(value) !== id
                        ? ` · ${requestEffort(value)}`
                        : ""}
                    </span>
                  ))}
                {namedVariants.length > 0 && (
                  <small>自定义档位保留原有配置</small>
                )}
                {Array.isArray(configuredEfforts) &&
                  configuredEfforts.length > 0 && (
                    <small>模型能力声明：{configuredEfforts.join("、")}</small>
                  )}
              </div>
            )}
            <div className="op-actions">
              <Button
                type="button"
                variant="outline"
                disabled={makeDefault === selected}
                onClick={() => setMakeDefault(selected)}
              >
                {makeDefault === selected ? "将设为默认模型" : "设为默认模型"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-label="从列表移除模型"
                onClick={() => {
                  const next = field(models, selected, undefined);
                  setModels(next);
                  const first = Object.keys(next)[0];
                  setSelected(first ?? "");
                  setAdding(!first);
                  if (makeDefault === selected) setMakeDefault("");
                }}
              >
                <Trash2 size={15} /> 移除模型
              </Button>
            </div>
          </div>
        )}
      </div>
      <ErrorText error={error} />
      <div className="op-edit-actions">
        <Button type="button" variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "正在生成预览" : "预览更改"}
        </Button>
      </div>
    </form>
  );
}
