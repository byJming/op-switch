import { useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { object, type Change, type Source } from "./domain";
import {
  effortOptions,
  fastBody,
  modelDraft,
  packages,
  type Preference,
  type Protocol,
} from "./models";
import { useModelCatalog } from "./useModelCatalog";
import { Button, ErrorText, Field, httpUrl, Panel } from "./ui";
import { EffortChoices, ModelPicker } from "./ModelPicker";

export function ProviderWizard({
  preferences,
  target,
  preview,
}: {
  preferences: Preference;
  target: Source | undefined;
  preview: (target: Source, changes: Change[], title: string) => Promise<void>;
}) {
  const [endpoint, setEndpoint] = useState("");
  const [key, setKey] = useState("");
  const [credentialMode, setCredentialMode] = useState("inline");
  const [protocol, setProtocol] = useState<Protocol>("chat");
  const [options, setOptions] = useState<string[] | null>(null);
  const catalog = useModelCatalog();
  const [selected, setSelected] = useState<string[]>([]);
  const [manual, setManual] = useState("");
  const [customId, setCustomId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState(0);
  const [makeDefault, setMakeDefault] = useState(true);
  const [editingModel, setEditingModel] = useState("");
  const [overrides, setOverrides] = useState<
    Record<
      string,
      {
        context?: number;
        output?: number;
        effort?: string;
        fast?: boolean;
        efforts?: string[];
      }
    >
  >({});

  function getUrl() {
    return httpUrl(endpoint, " API 端点", true);
  }

  async function discover(fetchModels: boolean) {
    setError("");
    setLoading(true);
    try {
      getUrl();
      setOptions(null);
      if (fetchModels) {
        try {
          setOptions(
            await invoke<string[]>("list_endpoint_models", {
              endpoint: {
                url: endpoint.trim(),
                key: credentialMode === "inline" ? key.trim() : "",
              },
            }),
          );
        } catch (error) {
          setError(String(error));
        }
      }
      setStage(1);
    } catch (error) {
      setError(String(error));
    } finally {
      setLoading(false);
    }
  }

  function toggle(id: string) {
    setSelected((previous) =>
      previous.includes(id)
        ? previous.filter((value) => value !== id)
        : [...previous, id],
    );
  }

  function draft(id: string) {
    let host = "";
    try {
      host = new URL(endpoint.trim()).hostname;
    } catch {
      /* The form validates the endpoint before saving. */
    }
    const hint = modelDraft(id, preferences, protocol, catalog.byId(id), host);
    const override = overrides[id];
    const limit = hint.config.limit;
    const context = override?.context ?? limit.context;
    const output = override?.output ?? limit.output;
    return {
      ...hint,
      config: {
        ...hint.config,
        limit: {
          context,
          output,
          ...(limit.input !== undefined && {
            input: Math.min(limit.input, context - output),
          }),
        },
        ...(override?.effort !== undefined && {
          settings: override.effort
            ? { reasoningEffort: override.effort }
            : undefined,
        }),
        ...(override?.efforts && {
          variants: override.efforts.map((effort) => ({
            id: effort,
            settings: { reasoningEffort: effort },
          })),
        }),
        ...(protocol !== "anthropic" &&
          override?.fast && { body: fastBody({}, true, false) }),
      },
    };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!target || !selected.length) return;
    setError("");
    try {
      const url = getUrl();
      const id =
        customId.trim() ||
        url.hostname
          .toLowerCase()
          .replace(/[^a-z\d]+/g, "-")
          .replace(/^-|-$/g, "") ||
        "custom";
      if (!/^[a-z\d][a-z\d_-]*$/i.test(id))
        throw new Error("供应商 ID 只能使用字母、数字、下划线和短横线");
      if (
        Object.prototype.hasOwnProperty.call(
          object(target.config?.providers),
          id,
        ) ||
        Object.prototype.hasOwnProperty.call(
          object(target.config?.provider),
          id,
        )
      ) {
        throw new Error(
          "所选文件中已有同名供应商，请选择其他 ID 或编辑现有条目",
        );
      }
      const value = key.trim();
      if (credentialMode === "env" && !/^[A-Z_][A-Z_0-9]*$/i.test(value))
        throw new Error("请输入环境变量名，例如 GATEWAY_API_KEY");
      if (credentialMode === "file" && !value)
        throw new Error("请输入密钥文件路径");
      const apiKey =
        credentialMode === "inline" ? value : `{${credentialMode}:${value}}`;
      const models = Object.fromEntries(
        selected.map((model) => [model, draft(model).config]),
      );
      for (const model of Object.values(models)) {
        const { context, output } = model.limit;
        if (
          !Number.isSafeInteger(context) ||
          !Number.isSafeInteger(output) ||
          output < 1 ||
          output >= context
        ) {
          throw new Error(
            "模型上下文和输出上限必须为正整数，且输出上限小于上下文",
          );
        }
      }
      const changes: Change[] = [
        {
          path: ["providers", id],
          value: {
            name: url.hostname,
            package: packages[protocol],
            settings: {
              baseURL: url.toString().replace(/\/$/, ""),
              ...(apiKey && { apiKey }),
            },
            models,
          },
        },
      ];
      if (makeDefault)
        changes.push({ path: ["model"], value: `${id}/${selected[0]}` });
      await preview(target, changes, `添加供应商 ${id}`);
    } catch (error) {
      setError(String(error));
    }
  }

  const list = [
    ...new Set([
      ...(options ?? catalog.suggested).filter((id) => !id.includes("#")),
      ...selected,
    ]),
  ];
  const activeModel = selected.includes(editingModel)
    ? editingModel
    : selected[0];
  return (
    <Panel title={stage === 0 ? "连接供应商" : "选择模型"}>
      {stage === 0 ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void discover(true);
          }}
          className="op-stack"
        >
          <Field label="API 端点">
            <input
              type="url"
              required
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              placeholder="https://gateway.example.com/v1"
            />
          </Field>
          <div className="op-grid two">
            <Field label="凭据方式">
              <select
                value={credentialMode}
                onChange={(event) => {
                  setCredentialMode(event.target.value);
                  setKey("");
                }}
              >
                <option value="inline">API Key</option>
                <option value="env">环境变量</option>
                <option value="file">密钥文件</option>
              </select>
            </Field>
            <Field
              label={
                credentialMode === "inline"
                  ? "API Key（可选）"
                  : credentialMode === "env"
                    ? "环境变量名"
                    : "密钥文件路径"
              }
            >
              <input
                autoComplete="off"
                type={credentialMode === "inline" ? "password" : "text"}
                value={key}
                onChange={(event) => setKey(event.target.value)}
              />
            </Field>
          </div>
          <Field label="接口协议">
            <select
              value={protocol}
              onChange={(event) => setProtocol(event.target.value as Protocol)}
            >
              <option value="chat">OpenAI Chat 兼容</option>
              <option value="responses">OpenAI Responses 兼容</option>
              <option value="anthropic">Anthropic Messages 兼容</option>
            </select>
          </Field>
          <div className="op-actions">
            <Button
              type="submit"
              disabled={
                loading ||
                credentialMode !== "inline" ||
                protocol === "anthropic"
              }
            >
              {loading ? "正在获取…" : "从端点获取模型"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => void discover(false)}
            >
              手动选择
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={(event) => void save(event)} className="op-stack">
          <Field label="供应商 ID（可选）">
            <input
              value={customId}
              onChange={(event) => setCustomId(event.target.value)}
              placeholder="由域名生成"
            />
          </Field>
          <ModelPicker
            ids={list}
            selected={new Set(selected)}
            onSelect={toggle}
            label={options === null ? "公开模型目录" : "端点模型目录"}
          />
          <div className="op-actions">
            <input
              aria-label="手动模型 ID"
              placeholder="输入端点使用的模型 ID"
              value={manual}
              onChange={(event) => setManual(event.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!manual.trim() || manual.includes("#")}
              onClick={() => {
                if (!selected.includes(manual.trim())) toggle(manual.trim());
                setManual("");
              }}
            >
              加入
            </Button>
          </div>
          {activeModel && (
            <details>
              <summary>调整模型参数</summary>
              <Field label="正在调整">
                <select
                  value={activeModel}
                  onChange={(event) => setEditingModel(event.target.value)}
                >
                  {selected.map((id) => (
                    <option key={id}>{id}</option>
                  ))}
                </select>
              </Field>
              {[activeModel].map((id) => {
                const hint = draft(id);
                const override = (
                  key: "context" | "output" | "effort" | "fast" | "efforts",
                  value: number | string | boolean | string[],
                ) =>
                  setOverrides((previous) => ({
                    ...previous,
                    [id]: { ...previous[id], [key]: value },
                  }));
                return (
                  <div key={id} className="op-stack">
                    <div className="op-grid three">
                      <Field label="上下文">
                        <input
                          type="number"
                          min="2"
                          value={hint.config.limit.context}
                          onChange={(e) =>
                            override("context", Number(e.target.value))
                          }
                        />
                      </Field>
                      <Field label="输出上限">
                        <input
                          type="number"
                          min="1"
                          value={hint.config.limit.output}
                          onChange={(e) =>
                            override("output", Number(e.target.value))
                          }
                        />
                      </Field>
                      <Field label="未选档位时的思考强度">
                        <input
                          value={hint.config.settings?.reasoningEffort ?? ""}
                          placeholder={hint.effortSuggestion || "由端点决定"}
                          onChange={(e) => override("effort", e.target.value)}
                        />
                      </Field>
                    </div>
                    {protocol !== "anthropic" && (
                      <EffortChoices
                        options={effortOptions}
                        checked={(effort) =>
                          !!hint.config.variants?.some(
                            (variant) => variant.id === effort,
                          )
                        }
                        change={(effort, checked) => {
                          const current =
                            hint.config.variants?.map(
                              (variant) => variant.id,
                            ) ?? [];
                          override(
                            "efforts",
                            checked
                              ? [...current, effort]
                              : current.filter((value) => value !== effort),
                          );
                        }}
                      />
                    )}
                    {protocol !== "anthropic" && (
                      <label className="op-inline">
                        <input
                          type="checkbox"
                          checked={!!overrides[id]?.fast}
                          onChange={(event) =>
                            override("fast", event.target.checked)
                          }
                        />
                        Fast 模式（端点须支持优先服务）
                      </label>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => toggle(id)}
                    >
                      从选择中移除
                    </Button>
                  </div>
                );
              })}
            </details>
          )}
          <label className="op-inline">
            <input
              type="checkbox"
              checked={makeDefault}
              onChange={(event) => setMakeDefault(event.target.checked)}
            />
            首选模型设为默认
          </label>
          <div className="op-actions">
            <Button type="submit" disabled={!target || !selected.length}>
              预览 {selected.length} 个模型
            </Button>
            <Button type="button" variant="outline" onClick={() => setStage(0)}>
              返回
            </Button>
          </div>
        </form>
      )}
      <ErrorText error={error} />
    </Panel>
  );
}
