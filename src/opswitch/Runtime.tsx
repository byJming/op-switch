import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Activity, Cpu, RefreshCw, Server } from "lucide-react";
import { object, printable, redact, text, type Context } from "./domain";
import { Button, ErrorText, Panel } from "./ui";

type Status = {
  version: string;
  v2: boolean;
  status?: string;
  serviceError?: string;
};
const tabs = {
  models: "可用模型",
  mcp: "MCP",
  plugins: "插件",
  sessions: "会话用量",
  usage: "额度",
  config: "生效配置",
} as const;
type View = keyof typeof tabs;
const statuses: Record<string, string> = {
  connected: "已连接",
  pending: "连接中",
  disabled: "已停用",
  failed: "失败",
  needs_auth: "需要授权",
  active: "已加载",
};
const number = (value: unknown) =>
  typeof value === "number" ? value.toLocaleString("zh-CN") : "—";

export function Runtime({ context }: { context: Context }) {
  const [status, setStatus] = useState<Status>();
  const [statusError, setStatusError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [view, setView] = useState<View>("models");
  const [data, setData] = useState<unknown>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloading, setReloading] = useState(false);
  const address = status?.status?.match(/https?:\/\/[^\s]+/)?.[0];
  const ready = !!address && status?.v2 === true;

  useEffect(() => {
    let active = true;
    setStatus(undefined);
    setStatusError("");
    void invoke<Status>("runtime_status", { context }).then(
      (result) => {
        if (active) setStatus(result);
      },
      (failure) => {
        if (active) setStatusError(String(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [context, refresh]);

  useEffect(() => {
    let active = true;
    setData(undefined);
    setError("");
    if (ready)
      void invoke("runtime_query", { context, resource: view }).then(
        (result) => {
          if (active) setData(result);
        },
        (failure) => {
          if (active) setError(String(failure));
        },
      );
    return () => {
      active = false;
    };
  }, [context, ready, view, refresh]);

  async function reload() {
    setReloading(true);
    setError("");
    setNotice("");
    try {
      await invoke("runtime_query", { context, resource: "reload" });
      setNotice("OpenCode 已重新加载配置");
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setReloading(false);
    }
  }

  return (
    <>
      <section className="op-runtime-cards">
        <article className="op-panel">
          <Cpu size={18} />
          <small>OpenCode CLI</small>
          <strong>
            {status?.version || (statusError ? "无法运行" : "正在检测…")}
          </strong>
        </article>
        <article className="op-panel">
          <Server size={18} />
          <small>后台服务</small>
          <strong className={ready ? "op-positive" : ""}>
            {ready
              ? "运行中"
              : status?.v2 === false
                ? "需要 V2"
                : status || statusError
                  ? "未连接"
                  : "正在检测…"}
          </strong>
          {address && <code className="op-path">{address}</code>}
        </article>
        <article className="op-panel">
          <Activity size={18} />
          <small>查询范围</small>
          <strong>{context.project ? "所选项目" : "全局"}</strong>
          {context.project && (
            <code className="op-path">{context.project}</code>
          )}
        </article>
      </section>
      <ErrorText error={statusError} />
      {!ready && status?.v2 && (
        <p className="op-muted">
          启动 OpenCode 后，点击「刷新状态」查看服务数据。
        </p>
      )}
      <Panel
        title="服务数据"
        action={
          <div className="op-actions">
            <Button
              variant="outline"
              onClick={() => {
                setNotice("");
                setRefresh((value) => value + 1);
              }}
            >
              <RefreshCw size={14} />
              刷新状态
            </Button>
            <Button
              variant="ghost"
              disabled={!ready || reloading}
              onClick={() => void reload()}
            >
              {reloading ? "正在加载…" : "重新加载配置"}
            </Button>
          </div>
        }
      >
        <div className="op-stack">
          <nav className="op-tabs" aria-label="服务数据分类">
            {Object.entries(tabs).map(([key, label]) => (
              <button
                type="button"
                key={key}
                disabled={!ready || reloading}
                className={view === key ? "selected" : ""}
                aria-pressed={view === key}
                onClick={() => setView(key as View)}
              >
                {label}
              </button>
            ))}
          </nav>
          {notice && (
            <p className="op-notice" role="status">
              {notice}
            </p>
          )}
          <ErrorText error={error} />
          {ready &&
            !error &&
            (data === undefined ? (
              <p role="status" className="op-muted">
                正在查询…
              </p>
            ) : (
              <RuntimeData key={view} view={view} data={data} />
            ))}
        </div>
      </Panel>
    </>
  );
}

function RuntimeData({ view, data }: { view: View; data: unknown }) {
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(30);
  if (view === "config") {
    const config = object(object(data).data ?? data);
    const model = config.model;
    const name =
      typeof model === "string"
        ? model
        : [text(object(model).providerID), text(object(model).model)]
            .filter(Boolean)
            .join("/");
    return (
      <>
        <dl className="op-config-summary">
          <dt>默认模型</dt>
          <dd>{name || "由 OpenCode 选择"}</dd>
          <dt>供应商</dt>
          <dd>
            {Object.keys(object(config.providers ?? config.provider)).length}
          </dd>
          <dt>MCP 服务</dt>
          <dd>{Object.keys(object(object(config.mcp).servers)).length}</dd>
        </dl>
        <details>
          <summary>查看配置详情</summary>
          <pre className="op-output">{printable(redact(data))}</pre>
        </details>
      </>
    );
  }
  const payload = object(data).data;
  if (view === "usage") return <Usage data={payload} />;
  const entries = Array.isArray(payload) ? payload.map(object) : [];
  if (!entries.length)
    return <div className="op-empty">暂无{tabs[view]}数据</div>;
  const visible = entries.filter(
    (row) =>
      view !== "models" ||
      (row.enabled !== false &&
        `${row.name} ${row.id} ${row.providerID}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())),
  );
  return (
    <>
      {view === "models" && (
        <input
          type="search"
          aria-label="搜索可用模型"
          placeholder="按名称、ID 或供应商搜索"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setCount(30);
          }}
        />
      )}
      <small className="op-muted">{visible.length} 条记录</small>
      <div className="op-rows">
        {visible.slice(0, count).map((row, index) => (
          <RuntimeRow
            key={`${text(row.providerID)}:${text(row.id ?? row.name)}:${index}`}
            view={view}
            row={row}
          />
        ))}
      </div>
      {visible.length > count && (
        <Button variant="outline" onClick={() => setCount(count + 30)}>
          显示更多
        </Button>
      )}
    </>
  );
}

function RuntimeRow({
  view,
  row,
}: {
  view: Exclude<View, "config" | "usage">;
  row: ReturnType<typeof object>;
}) {
  let name = text(row.name) || text(row.id);
  let subtitle = "";
  let status = "";
  let meta = "";
  if (view === "models") {
    subtitle = [text(row.providerID), text(row.id)].filter(Boolean).join("/");
    meta = `上下文 ${number(object(row.limit).context)} · 输出 ${number(object(row.limit).output)}`;
  } else if (view === "sessions") {
    name = text(row.title) || "未命名会话";
    const model = object(row.model);
    subtitle = [text(model.providerID), text(model.model ?? model.modelID)]
      .filter(Boolean)
      .join("/");
    const tokens = object(row.tokens);
    meta = `输入 ${number(tokens.input)} · 输出 ${number(tokens.output)}${typeof row.cost === "number" ? ` · $${row.cost.toFixed(4)}` : ""}`;
  } else {
    const source = object(row.source);
    const state = object(row.status ?? row.state);
    name =
      text(row.title) ||
      name ||
      text(source.target ?? source.path) ||
      "内置插件";
    subtitle = text(source.target) || text(source.version);
    status = text(state.status);
    if (state.error) meta = "可在 OpenCode 中查看错误详情";
  }
  return (
    <article className="op-runtime-row">
      <div>
        <strong>{name}</strong>
        {subtitle && <small>{subtitle}</small>}
      </div>
      <div>
        {status && (
          <span className={`op-chip op-status-${status}`}>
            {statuses[status] ?? status}
          </span>
        )}
        {meta && <small>{meta}</small>}
      </div>
    </article>
  );
}

function Usage({ data }: { data: unknown }) {
  const { go, budgets, workspace } = object(data);
  const periods = { rolling: "滚动窗口", weekly: "每周", monthly: "每月" };
  const meters = Object.entries(periods).flatMap(([key, label]) => {
    const meter = object(object(go)[key]);
    return typeof meter.percent === "number"
      ? [
          {
            label,
            id: key,
            percent: meter.percent,
            resetsAt: meter.resetsAt,
            detail: "",
          },
        ]
      : [];
  });
  for (const value of Array.isArray(budgets) ? budgets : []) {
    const { id, limit, spent, resetsAt } = object(value);
    if (typeof limit === "number" && limit > 0 && typeof spent === "number")
      meters.push({
        id: text(id),
        label: `预算 ${text(id)}`,
        percent: (spent / limit) * 100,
        resetsAt,
        detail: `$${number(spent)} / $${number(limit)}`,
      });
  }
  if (!meters.length)
    return <div className="op-empty">当前工作区没有返回额度信息</div>;
  return (
    <section className="op-stack">
      {text(object(workspace).name) && (
        <strong>{text(object(workspace).name)}</strong>
      )}
      {meters.map(({ id, label, percent, resetsAt, detail }) => (
        <article className="op-meter" key={id}>
          <div>
            <strong>{label}</strong>
            <span>{detail || `${Math.round(percent)}% 已用`}</span>
          </div>
          <progress
            aria-label={label}
            max={100}
            value={Math.min(100, Math.max(0, percent))}
          />
          {typeof resetsAt === "number" && resetsAt > 0 && (
            <small>重置时间 {new Date(resetsAt).toLocaleString("zh-CN")}</small>
          )}
        </article>
      ))}
    </section>
  );
}
