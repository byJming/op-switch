import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { object, printable, text, type Source } from "./domain";
import type { Queue } from "./Resources";
import { Button, Editor, ErrorText, Field } from "./ui";

const actions = [
  "provider.use",
  "tool.use",
  "integration.connect",
  "integration.use",
  "mcp.use",
  "skill.use",
  "plugin.use",
  "websearch.use",
];
const effects = { allow: "允许", ask: "询问", deny: "拒绝" };

export function ExtensionSettings({
  source,
  field,
  queue,
  label,
}: {
  source?: Source;
  field: string;
  queue: Queue;
  label: string;
}) {
  const initial = source?.config?.[field];
  const rules = field === "permissions" || field === "policies";
  const references = field === "references";
  const [entries, setEntries] = useState<unknown[]>(() =>
    Array.isArray(initial)
      ? initial
      : references
        ? Object.entries(object(initial))
        : [],
  );
  const [advanced, setAdvanced] = useState(
    initial !== undefined &&
      (references
        ? initial === null ||
          typeof initial !== "object" ||
          Array.isArray(initial)
        : !Array.isArray(initial)),
  );
  const [raw, setRaw] = useState(printable(initial ?? (references ? {} : [])));
  const [value, setValue] = useState("");
  const [name, setName] = useState("");
  const [action, setAction] = useState(
    field === "policies" ? actions[0] : "shell",
  );
  const [effect, setEffect] = useState(field === "policies" ? "deny" : "ask");
  const [error, setError] = useState("");
  const structured = () =>
    references ? Object.fromEntries(entries as [string, unknown][]) : entries;

  function add() {
    const target = value.trim();
    if (!target) return;
    const id = name.trim();
    if (
      references &&
      (!id || entries.some((entry) => Array.isArray(entry) && entry[0] === id))
    ) {
      setError("请输入唯一的引用名称。");
      return;
    }
    if (rules && !action.trim()) {
      setError("请输入工具或选择策略类型。");
      return;
    }
    const entry = rules
      ? { action: action.trim(), resource: target, effect }
      : references
        ? [id, target]
        : target;
    setEntries([...entries, entry]);
    setName("");
    setValue("");
    setError("");
  }

  function move(index: number, direction: number) {
    const next = [...entries];
    [next[index], next[index + direction]] = [
      next[index + direction],
      next[index],
    ];
    setEntries(next);
  }

  async function preview(remove = false) {
    if (!source) return;
    setError("");
    try {
      await queue(
        source,
        [
          remove
            ? { path: [field], remove: true }
            : {
                path: [field],
                value: advanced ? JSON.parse(raw) : structured(),
              },
        ],
        `${remove ? "移除" : "更新"}${label}`,
      );
    } catch (failure) {
      setError(String(failure));
    }
  }

  return (
    <div className="op-stack">
      <div className="op-actions">
        <Button
          variant="ghost"
          aria-pressed={advanced}
          onClick={() => {
            if (!advanced) setRaw(printable(structured()));
            else {
              try {
                const parsed: unknown = JSON.parse(raw);
                if (
                  references
                    ? !parsed ||
                      typeof parsed !== "object" ||
                      Array.isArray(parsed)
                    : !Array.isArray(parsed)
                )
                  throw new Error("这个配置格式需要在高级 JSON 中编辑。");
                setEntries(
                  references
                    ? Object.entries(object(parsed))
                    : (parsed as unknown[]),
                );
              } catch (failure) {
                setError(String(failure));
                return;
              }
            }
            setError("");
            setAdvanced(!advanced);
          }}
        >
          {advanced ? "切换到列表" : "高级 JSON"}
        </Button>
      </div>
      {advanced ? (
        <Editor value={raw} onChange={setRaw} label={label} raw />
      ) : (
        <>
          {!entries.length && <div className="op-empty">暂无{label}条目</div>}
          {entries.map((entry, index) => {
            const rule = object(entry);
            const [id, target] =
              references && Array.isArray(entry) ? entry : ["", ""];
            const title = rules
              ? text(rule.action) || "自定义规则"
              : references
                ? text(id)
                : typeof entry === "string"
                  ? entry
                  : text(rule.package) || "自定义条目";
            const subtitle = rules
              ? `${text(rule.resource)} · ${effects[text(rule.effect) as keyof typeof effects] ?? text(rule.effect)}`
              : references
                ? typeof target === "string"
                  ? target
                  : text(object(target).path ?? object(target).repository)
                : "";
            return (
              <article className="op-runtime-row" key={index}>
                <div>
                  <strong>{title}</strong>
                  {subtitle && <small>{subtitle}</small>}
                </div>
                <div className="op-actions">
                  {!references && (rules || field === "plugins") && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon-compact"
                        aria-label={`上移 ${title}`}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp size={14} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-compact"
                        aria-label={`下移 ${title}`}
                        disabled={index === entries.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown size={14} />
                      </Button>
                    </>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-compact"
                    aria-label={`移除 ${title}`}
                    onClick={() =>
                      setEntries(
                        entries.filter((_, position) => position !== index),
                      )
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </article>
            );
          })}
          <form
            className="op-inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              add();
            }}
          >
            {references && (
              <Field label="引用名称">
                <input
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </Field>
            )}
            {rules && (
              <Field label={field === "policies" ? "策略类型" : "工具操作"}>
                {field === "policies" ? (
                  <select
                    value={action}
                    onChange={(event) => setAction(event.target.value)}
                  >
                    {actions.map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    required
                    value={action}
                    onChange={(event) => setAction(event.target.value)}
                  />
                )}
              </Field>
            )}
            <Field
              label={
                rules
                  ? "匹配资源"
                  : references
                    ? "目录或 Git 仓库"
                    : field === "plugins"
                      ? "插件包名"
                      : "路径或 URL"
              }
            >
              <input
                required
                value={value}
                placeholder={rules ? "*" : undefined}
                onChange={(event) => setValue(event.target.value)}
              />
            </Field>
            {rules && (
              <Field label="处理方式">
                <select
                  value={effect}
                  onChange={(event) => setEffect(event.target.value)}
                >
                  {Object.entries(effects)
                    .filter(([id]) => field !== "policies" || id !== "ask")
                    .map(([id, title]) => (
                      <option key={id} value={id}>
                        {title}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            <Button type="submit" variant="outline" disabled={!source}>
              <Plus size={14} />
              加入列表
            </Button>
          </form>
          {rules && (
            <small className="op-muted">
              同一资源匹配多个条目时，按 OpenCode 的规则顺序处理。
            </small>
          )}
        </>
      )}
      <div className="op-actions">
        <Button disabled={!source} onClick={() => void preview()}>
          预览修改
        </Button>
        {advanced && initial !== undefined && (
          <Button variant="outline" onClick={() => void preview(true)}>
            移除整个配置项
          </Button>
        )}
      </div>
      <ErrorText error={error} />
    </div>
  );
}
