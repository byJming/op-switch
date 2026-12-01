import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Layers3, Pencil } from "lucide-react";
import {
  defaultModel,
  entries,
  object,
  text,
  type Change,
  type Context,
  type Source,
} from "./domain";
import { effortOptions, reasoningVariants, requestEffort } from "./models";
import { ModelPicker } from "./ModelPicker";
import type { Queue } from "./Resources";
import { Button, EditDialog, ErrorText, Field } from "./ui";

const effortPaths = [
  ["body", "reasoning", "effort"],
  ["body", "reasoning_effort"],
  ["settings", "reasoningEffort"],
  ["options", "reasoningEffort"],
  ["reasoningEffort"],
];
const valueAt = (value: unknown, path: string[]) =>
  path.reduce<unknown>((parent, key) => object(parent)[key], value);

export function DefaultModel({
  sources,
  target,
  context,
  queue,
}: {
  sources: Source[];
  target?: Source;
  context: Context;
  queue: Queue;
}) {
  const [open, setOpen] = useState(false);
  const current = defaultModel(sources);
  const configured = useMemo(() => {
    const models = new Map<string, ReturnType<typeof entries>[number]>();
    for (const entry of entries(sources, "provider")) {
      for (const id of Object.keys(object(entry.value.models)))
        models.set(`${entry.id}/${id}`, entry);
    }
    return models;
  }, [sources]);
  const owner = configured.get(current?.model ?? "");
  const modelId = current?.model.slice((owner?.id.length ?? 0) + 1) ?? "";
  const strength =
    requestEffort(object(object(owner?.value.models)[modelId])) ||
    requestEffort(object(owner?.value));

  return (
    <>
      <section className="op-default-card op-panel">
        <div className="op-provider-icon">
          <Layers3 size={19} />
        </div>
        <div className="op-row-main">
          <small className="op-muted">默认模型</small>
          <strong>{current?.model ?? "由 OpenCode 选择"}</strong>
          {strength && <small>默认思考强度 · {strength}</small>}
        </div>
        <Button
          variant="outline"
          disabled={!target}
          onClick={() => setOpen(true)}
        >
          <Pencil size={14} />
          调整默认模型
        </Button>
      </section>
      {open && target && (
        <DefaultModelDialog
          sources={sources}
          target={target}
          context={context}
          queue={queue}
          configured={configured}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function DefaultModelDialog({
  sources,
  target,
  context,
  queue,
  configured,
  close,
}: {
  sources: Source[];
  target: Source;
  context: Context;
  queue: Queue;
  configured: Map<string, ReturnType<typeof entries>[number]>;
  close: () => void;
}) {
  const current = defaultModel(sources);
  const [selected, setSelected] = useState(current?.model ?? "");
  const [modelTouched, setModelTouched] = useState(false);
  const [manual, setManual] = useState(false);
  const [override, setOverride] = useState<string>();
  const [available, setAvailable] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const targetIndex = sources.findIndex(({ id }) => id === target.id);
  const later = sources.slice(targetIndex + 1);
  const shadowed = defaultModel(later);
  const model = selected.trim();
  const [providerId, ...parts] = model.split("/");
  const id = parts.join("/");
  const entry = configured.get(model);
  const providerPath = entry?.key ?? ["providers", providerId];
  const modelPath = [...providerPath, "models", id];
  const local = object(valueAt(target.config, modelPath));
  const configuredModel = object(valueAt(entry?.source.config, modelPath));
  const live = object(available[model]);
  const effortPath = effortPaths.find(
    (path) => valueAt(local, path) !== undefined,
  ) ??
    effortPaths.find(
      (path) => valueAt(configuredModel, path) !== undefined,
    ) ?? [entry?.legacy ? "options" : "settings", "reasoningEffort"];
  const localEffort = text(valueAt(local, effortPath));
  const inherited =
    requestEffort(configuredModel) ||
    requestEffort(live) ||
    requestEffort(object(entry?.value));
  const declaredEfforts = object(
    object(configuredModel.capabilities ?? live.capabilities).reasoning,
  ).effort;
  const choices = [
    ...new Set(
      [
        ...reasoningVariants(configuredModel.variants ?? live.variants).map(
          ([, value]) => requestEffort(value),
        ),
        ...(Array.isArray(declaredEfforts)
          ? declaredEfforts.map(text).filter((effort) => effort !== "default")
          : []),
        localEffort,
        inherited,
      ].filter(Boolean),
    ),
  ];
  const blockedEffort = later.some((source) =>
    effortPaths.some(
      (path) => valueAt(source.config, [...modelPath, ...path]) !== undefined,
    ),
  );
  const ids = [...new Set([...configured.keys(), ...Object.keys(available)])]
    .filter((key) => {
      const owner = configured.get(key);
      return (
        object(
          object(owner?.value.models)[key.slice((owner?.id.length ?? 0) + 1)],
        ).disabled !== true
      );
    })
    .sort((left, right) => left.localeCompare(right));

  useEffect(() => {
    let active = true;
    void invoke("runtime_query", { context, resource: "models" })
      .then(
        (value) => {
          const data = object(value).data;
          if (!active || !Array.isArray(data)) return;
          setAvailable(
            Object.fromEntries(
              data
                .map(object)
                .filter(
                  (item) =>
                    item.enabled !== false &&
                    text(item.providerID) &&
                    text(item.id),
                )
                .map((item) => [`${item.providerID}/${item.id}`, item]),
            ),
          );
        },
        () => {},
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [context]);

  function select(value: string) {
    setSelected(value);
    setModelTouched(true);
    setOverride(undefined);
    setError("");
  }

  async function save() {
    const changes: Change[] = [];
    if (model && !/^[^/#\s]+\/[^#\s]+$/.test(model)) {
      setError("请输入供应商/模型 ID，例如 openai/gpt-6.1-sol。");
      return;
    }
    if (modelTouched && model && defaultModel([target])?.model !== model)
      changes.push({ path: ["model"], value: model });
    if (modelTouched && !model && target.config?.model !== undefined)
      changes.push({ path: ["model"], remove: true });
    if (model && override !== undefined && override !== localEffort) {
      const path = [...modelPath, ...effortPath];
      changes.push(
        override ? { path, value: override } : { path, remove: true },
      );
    }
    if (!changes.length) {
      close();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await queue(target, changes, "调整默认模型", { onApplied: close });
    } catch (failure) {
      setError(String(failure));
    } finally {
      setSaving(false);
    }
  }

  const fallback = defaultModel(sources.filter(({ id }) => id !== target.id));
  return (
    <EditDialog title="调整默认模型" description={target.id} close={close}>
      <div className="op-stack">
        <div className="op-actions">
          <Button
            variant={!model ? "neutral" : "outline"}
            aria-pressed={!model}
            onClick={() => select("")}
          >
            {fallback ? `继承 · ${fallback.model}` : "由 OpenCode 选择"}
          </Button>
          <Button
            variant="ghost"
            aria-pressed={manual}
            onClick={() => setManual(!manual)}
          >
            手动输入模型 ID
          </Button>
        </div>
        {manual && (
          <Field label="供应商/模型 ID">
            <input
              value={selected}
              placeholder="openai/gpt-6.1-sol"
              onChange={(event) => select(event.target.value)}
            />
          </Field>
        )}
        <ModelPicker
          ids={ids}
          activeId={model}
          label="可用模型"
          onSelect={select}
        />
        {loading && (
          <small className="op-muted" role="status">
            正在读取 OpenCode 的可用模型…
          </small>
        )}
        {model && (
          <div className="op-stack op-model-selection">
            <strong>{model}</strong>
            <Field label="默认思考强度">
              <select
                disabled={blockedEffort}
                value={override ?? localEffort}
                onChange={(event) => setOverride(event.target.value)}
              >
                <option value="">
                  {inherited && !localEffort
                    ? `继承 · ${inherited}`
                    : "继承供应商或上级配置"}
                </option>
                {(choices.length ? choices : effortOptions).map((effort) => (
                  <option key={effort}>{effort}</option>
                ))}
              </select>
            </Field>
            <small className="op-muted">
              {blockedEffort
                ? "更高优先级的配置已设置此模型的思考强度。"
                : "此强度用于该模型未指定档位的请求。"}
            </small>
          </div>
        )}
        {shadowed && (
          <p className="op-notice">
            当前写入目标会被更高优先级的默认模型覆盖。请切换到对应项目或配置文件。
          </p>
        )}
        <ErrorText error={error} />
        <footer className="op-edit-actions">
          <Button variant="outline" onClick={close}>
            取消
          </Button>
          <Button disabled={saving || !!shadowed} onClick={() => void save()}>
            预览更改
          </Button>
        </footer>
      </div>
    </EditDialog>
  );
}
