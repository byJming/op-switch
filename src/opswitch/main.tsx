import { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  Archive,
  CirclePlus,
  CodeXml,
  FolderOpen,
  Layers3,
  Palette,
  Plug,
  RefreshCw,
  Settings2,
} from "lucide-react";
import {
  chooseTarget,
  defaultModel,
  object,
  type Context,
  type Edit,
  type Preview,
  type Source,
} from "./domain";
import { defaults, modelPreferences, reasoningVariants } from "./models";
import { ProviderWizard } from "./ProviderWizard";
import { DefaultModel } from "./DefaultModel";
import { Definitions, ResourceList, type Queue } from "./Resources";
import { ExtensionSettings } from "./ExtensionSettings";
import { Runtime } from "./Runtime";
import { Appearance, Preferences } from "./Settings";
import {
  Button,
  DarkMode,
  EditDialog,
  Editor,
  ErrorText,
  ModelIcon,
  Panel,
} from "./ui";
import "../index.css";
import "./styles.css";

const pages = [
  { id: "providers", name: "供应商与模型", icon: Layers3 },
  { id: "mcp", name: "MCP", icon: Plug },
  { id: "resources", name: "代理与扩展", icon: CodeXml },
  { id: "appearance", name: "OpenCode 外观", icon: Palette },
  { id: "runtime", name: "运行状态", icon: Activity },
  { id: "backup", name: "备份", icon: Archive },
  { id: "settings", name: "设置", icon: Settings2 },
] as const;
type Page = (typeof pages)[number]["id"];
type Pending = {
  title: string;
  edit: Edit;
  preview: Preview;
  warnings: string[];
  onApplied?: () => void;
  beforeApply?: () => Promise<unknown>;
};
type Backup = { id: string; path: string; createdAt: string };
const kinds = {
  global: "全局",
  project: "项目",
  cli: "CLI",
  explicit: "显式文件",
  managed: "系统",
  inline: "环境变量",
};
const sections = {
  agent: ["代理", "设置代理的角色、提示词与使用的模型。"],
  command: ["命令", "管理 OpenCode 中通过 / 调用的快捷命令。"],
  skills: ["技能", "导入技能文件夹，或添加额外的技能搜索位置。"],
  instructions: ["项目指令", "编辑 AGENTS.md，或引用其他指令文件。"],
  plugins: ["插件", "管理由 OpenCode 加载的扩展包。"],
  permissions: ["工具权限", "按顺序配置工具何时允许、询问或拒绝。"],
  policies: ["访问策略", "限制模型、工具、MCP 等资源的使用。"],
  references: ["外部引用", "为代理提供可按名称引用的目录或 Git 仓库。"],
};
type Section = keyof typeof sections;
const primarySections: Section[] = ["agent", "command", "skills", "plugins"];
const extraSections: Section[] = [
  "instructions",
  "permissions",
  "policies",
  "references",
];
type ThemeMode = "system" | "light" | "dark";
const themeModes = { system: "跟随系统", light: "浅色", dark: "深色" } as const;

function loadPreference() {
  try {
    return modelPreferences(
      JSON.parse(localStorage.getItem("opswitch-models") ?? "{}"),
    );
  } catch {
    return defaults;
  }
}

function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const stored = localStorage.getItem("opswitch-theme");
    return stored === "light" || stored === "dark" ? stored : "system";
  });
  const [systemDark, setSystemDark] = useState(
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const dark = theme === "dark" || (theme === "system" && systemDark);
  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const change = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    system.addEventListener("change", change);
    setSystemDark(system.matches);
    return () => system.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    if (isTauri())
      void invoke("plugin:window|set_theme", {
        label: "main",
        value: dark ? "dark" : "light",
      }).catch(() => {});
  }, [dark]);
  const [page, setPage] = useState<Page>("providers");
  const [section, setSection] = useState<Section>("agent");
  const [fileView, setFileView] = useState(false);
  const [scope, setScope] = useState<"global" | "project">("global");
  const [project, setProject] = useState<string | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [selectedPath, setSelectedPath] = useState("");
  const [preferences, setPreferences] = useState(loadPreference);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [saving, setSaving] = useState(false);
  const [wizard, setWizard] = useState(false);
  const [version, setVersion] = useState<{
    version: string;
    v2: boolean;
  } | null>(null);
  const context = useMemo<Context>(() => ({ project }), [project]);
  const scoped = useMemo(
    () => (scope === "project" ? context : { project: null }),
    [scope, context],
  );
  const allowed = sources.filter(
    (item) => item.editable && item.kind === scope,
  );
  const target =
    allowed.find((item) => item.id === selectedPath) ??
    chooseTarget(sources, scope);
  const current = defaultModel(sources);
  const writable = version?.v2 === false ? undefined : target;
  const v2Blocked = version?.v2 === false;

  const refresh = useCallback(async () => {
    const files = await invoke<Source[]>("inspect_config", { context: scoped });
    setSources(files);
  }, [scoped]);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    setSources([]);
    setError("");
    void invoke<Source[]>("inspect_config", { context: scoped }).then(
      (files) => {
        if (active) setSources(files);
      },
      (error) => {
        if (active) setError(String(error));
      },
    );
    void invoke<{ version: string; v2: boolean }>("runtime_status", {
      context: scoped,
    }).then(
      (result) => {
        if (active) setVersion(result);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [scoped]);

  async function pickProject() {
    setError("");
    try {
      const directory = await open({ directory: true, multiple: false });
      if (typeof directory === "string") {
        setProject(directory);
        setScope("project");
        setSelectedPath("");
      }
    } catch (error) {
      setError(String(error));
    }
  }

  const queue: Queue = async (source, changes, title, options) => {
    if (
      v2Blocked &&
      (source.kind === "cli" ||
        options?.raw ||
        changes.some(
          (change) =>
            [
              "providers",
              "agents",
              "commands",
              "plugins",
              "permissions",
              "policies",
            ].includes(change.path[0]) || change.path[1] === "servers",
        ))
    ) {
      throw new Error("当前安装的是 OpenCode V1。请切换到 V2 后写入此配置");
    }
    const edit = {
      context: scoped,
      id: source.id,
      revision: source.revision,
      changes,
      raw: options?.raw,
    };
    const preview = await invoke<Preview>("preview_config", { edit });
    if (preview.before === preview.after) {
      setNotice("无需修改");
      return;
    }
    setPending({
      edit,
      preview,
      title,
      warnings: options?.warnings ?? [],
      onApplied: options?.onApplied,
      beforeApply: options?.beforeApply,
    });
  };

  async function apply() {
    if (!pending) return;
    setSaving(true);
    setError("");
    try {
      if (pending.beforeApply) {
        const latest = await invoke<Preview>("preview_config", {
          edit: pending.edit,
        });
        if (latest.revision !== pending.preview.revision)
          throw new Error("配置已变化，请重新生成预览。");
        await pending.beforeApply();
      }
      await invoke("apply_config", {
        edit: pending.edit,
        approval: pending.preview.revision,
      });
      setPending(null);
      pending.onApplied?.();
      setNotice("已写入配置 · 可在运行状态中验证");
      if (wizard) setWizard(false);
      await refresh();
    } catch (error) {
      setError(String(error));
      setPending(null);
    } finally {
      setSaving(false);
    }
  }

  const title = pages.find((item) => item.id === page)?.name;
  return (
    <DarkMode.Provider value={dark}>
      <div className="op-shell">
        <aside className="op-sidebar">
          <div className="op-brand">
            <ModelIcon />
            <div>
              <strong>OP Switch</strong>
              <span>OpenCode 管理器</span>
            </div>
          </div>
          <nav aria-label="主导航">
            {pages.map(({ id, name, icon: Icon }) => (
              <button
                type="button"
                key={id}
                onClick={() => {
                  setPage(id);
                  setNotice("");
                  setError("");
                }}
                aria-current={page === id ? "page" : undefined}
                aria-label={name}
                title={name}
              >
                <Icon size={17} strokeWidth={1.8} />
                <span>{name}</span>
              </button>
            ))}
          </nav>
          <div className="op-sidebar-status">
            <span className={version?.v2 ? "ready" : ""} />
            {version?.version || "OpenCode"}
          </div>
        </aside>
        <div className="op-main">
          <header className="op-topbar">
            <div className="op-scopes" aria-label="配置作用域">
              <button
                type="button"
                aria-pressed={scope === "global"}
                onClick={() => {
                  setScope("global");
                  setSelectedPath("");
                }}
              >
                全局
              </button>
              <button
                type="button"
                aria-pressed={scope === "project"}
                onClick={() =>
                  project ? setScope("project") : void pickProject()
                }
              >
                项目
              </button>
            </div>
            <Button
              variant="ghost"
              onClick={() => void pickProject()}
              title={project ?? undefined}
            >
              <FolderOpen size={15} />
              {scope === "project" && project
                ? project.split(/[\\/]/).filter(Boolean).slice(-1)[0]
                : "选择项目"}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="op-refresh"
              aria-label="刷新配置"
              onClick={() =>
                void refresh().then(
                  () => setNotice("已刷新配置"),
                  (error) => setError(String(error)),
                )
              }
            >
              <RefreshCw size={15} />
            </Button>
          </header>
          <main className="op-content">
            <div className="op-heading">
              <h1>{title}</h1>
              {page === "providers" && (
                <Button disabled={!writable} onClick={() => setWizard(true)}>
                  <CirclePlus size={16} />
                  添加供应商
                </Button>
              )}
            </div>
            {notice && (
              <div className="op-notice" role="status">
                {notice}
              </div>
            )}
            <ErrorText error={error} />
            {v2Blocked && (
              <div className="op-notice">
                已检测到 OpenCode V1，V2 原生配置写入受限。
              </div>
            )}
            {target && ["providers", "mcp", "resources"].includes(page) && (
              <label className="op-target">
                <span>写入目标</span>
                <select
                  title={target.id}
                  value={target.id}
                  onChange={(event) => setSelectedPath(event.target.value)}
                >
                  {allowed.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.id}
                      {item.exists ? "" : "（新建）"}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {page === "providers" && (
              <>
                {wizard && (
                  <EditDialog
                    title="添加供应商"
                    description={writable?.id}
                    close={() => setWizard(false)}
                  >
                    <ProviderWizard
                      preferences={preferences}
                      target={writable}
                      preview={queue}
                    />
                  </EditDialog>
                )}
                <DefaultModel
                  key={scoped.project ?? "global"}
                  sources={sources}
                  target={writable}
                  context={scoped}
                  queue={queue}
                />
                <ResourceList
                  kind="provider"
                  sources={sources}
                  target={writable}
                  queue={queue}
                  preferences={preferences}
                  currentModel={current?.model}
                />
              </>
            )}
            {page === "mcp" && (
              <ResourceList
                kind="mcp"
                sources={sources}
                target={writable}
                queue={queue}
              />
            )}
            {page === "resources" && (
              <>
                <nav
                  className="op-tabs op-resource-tabs"
                  aria-label="代理与扩展分类"
                >
                  {primarySections.map((id) => (
                    <button
                      type="button"
                      className={section === id ? "selected" : ""}
                      aria-pressed={section === id}
                      onClick={() => {
                        setSection(id);
                        setFileView(false);
                      }}
                      key={id}
                    >
                      {sections[id][0]}
                    </button>
                  ))}
                  <select
                    aria-label="更多设置"
                    value={extraSections.includes(section) ? section : ""}
                    onChange={(event) => {
                      if (event.target.value)
                        setSection(event.target.value as Section);
                    }}
                  >
                    <option value="" disabled>
                      更多设置
                    </option>
                    {extraSections.map((id) => (
                      <option value={id} key={id}>
                        {sections[id][0]}
                      </option>
                    ))}
                  </select>
                </nav>
                <p className="op-muted">{sections[section][1]}</p>
                {section === "agent" || section === "command" ? (
                  <>
                    <div className="op-tabs" aria-label="定义来源">
                      <button
                        type="button"
                        className={!fileView ? "selected" : ""}
                        aria-pressed={!fileView}
                        onClick={() => setFileView(false)}
                      >
                        配置中的{sections[section][0]}
                      </button>
                      <button
                        type="button"
                        className={fileView ? "selected" : ""}
                        aria-pressed={fileView}
                        onClick={() => setFileView(true)}
                      >
                        Markdown 文件
                      </button>
                    </div>
                    {fileView ? (
                      <Definitions
                        key={`${scope}:${scoped.project}:${section}`}
                        context={scoped}
                        scope={scope}
                        kind={`${section}s`}
                      />
                    ) : (
                      <ResourceList
                        key={section}
                        kind={section}
                        sources={sources}
                        target={writable}
                        queue={queue}
                      />
                    )}
                  </>
                ) : section !== "skills" && section !== "instructions" ? (
                  <Panel
                    key={`${section}:${writable?.id}:${writable?.revision}`}
                    title={sections[section][0]}
                  >
                    <ExtensionSettings
                      source={writable}
                      field={section}
                      queue={queue}
                      label={sections[section][0]}
                    />
                  </Panel>
                ) : (
                  <>
                    <Definitions
                      key={`${scope}:${scoped.project}:${section}`}
                      context={scoped}
                      scope={scope}
                      kind={section}
                    />
                    <details className="op-panel">
                      <summary>
                        {section === "skills"
                          ? "额外的技能搜索位置"
                          : "额外的指令文件"}
                      </summary>
                      <ExtensionSettings
                        key={`${section}:${writable?.id}:${writable?.revision}`}
                        source={writable}
                        field={section}
                        queue={queue}
                        label={sections[section][0]}
                      />
                    </details>
                  </>
                )}
              </>
            )}
            {page === "appearance" && (
              <Appearance
                sources={sources}
                context={scoped}
                scope={scope}
                enabled={!v2Blocked}
                queue={queue}
                refresh={refresh}
              />
            )}
            {page === "runtime" && (
              <Runtime key={scoped.project ?? "global"} context={scoped} />
            )}
            {page === "backup" && <Backups refresh={refresh} />}
            {page === "settings" && (
              <>
                <Panel title="OP Switch 外观">
                  <div className="op-tabs" aria-label="OP Switch 主题">
                    {Object.entries(themeModes).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={theme === mode ? "selected" : ""}
                        aria-pressed={theme === mode}
                        onClick={() => {
                          localStorage.setItem("opswitch-theme", mode);
                          setTheme(mode as ThemeMode);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </Panel>
                <Preferences
                  value={preferences}
                  save={(value) => {
                    localStorage.setItem(
                      "opswitch-models",
                      JSON.stringify(value),
                    );
                    setPreferences(value);
                  }}
                />
                <details className="op-panel">
                  <summary>配置文件与优先级</summary>
                  <ConfigFiles
                    sources={sources}
                    context={scoped}
                    queue={queue}
                  />
                </details>
              </>
            )}
          </main>
        </div>
        {pending && (
          <PreviewDialog
            pending={pending}
            saving={saving}
            cancel={() => setPending(null)}
            apply={() => void apply()}
          />
        )}
      </div>
    </DarkMode.Provider>
  );
}

function PreviewDialog({
  pending,
  saving,
  cancel,
  apply,
}: {
  pending: Pending;
  saving: boolean;
  cancel: () => void;
  apply: () => void;
}) {
  const [reveal, setReveal] = useState(false);
  return (
    <EditDialog
      title={pending.title}
      description={pending.edit.id}
      alert
      close={() => {
        if (!saving) cancel();
      }}
    >
      <div className="op-stack">
        {pending.warnings.map((warning) => (
          <p key={warning} className="op-notice">
            {warning}
          </p>
        ))}
        {reveal ? (
          <div className="op-grid two">
            <div>
              <h3>修改前</h3>
              <pre className="op-output">
                {pending.preview.before ?? "（文件不存在）"}
              </pre>
            </div>
            <div>
              <h3>修改后</h3>
              <pre className="op-output">{pending.preview.after}</pre>
            </div>
          </div>
        ) : pending.edit.raw !== undefined ? (
          <p>更新原始配置</p>
        ) : (
          <ul className="op-change-list">
            {pending.edit.changes.map((change) => {
              const modelValue = object(change.value);
              const count = Object.keys(object(modelValue.models)).length;
              const variants = reasoningVariants(modelValue.variants)
                .map(([id]) => id)
                .filter(Boolean);
              const details = [
                variants.length ? `档位 ${variants.join("、")}` : "",
                object(modelValue.body).service_tier === "priority"
                  ? "Fast"
                  : "",
              ].filter(Boolean);
              const title =
                change.path[0] === "model" ? "默认模型" : change.path.at(-1);
              const value = change.remove
                ? "移除"
                : change.path[0] === "model"
                  ? String(change.value)
                  : count
                    ? `${count} 个模型`
                    : ["更新", ...details].join(" · ");
              return (
                <li key={change.path.join("/")}>
                  <strong>{title}</strong>
                  <span>{value}</span>
                </li>
              );
            })}
          </ul>
        )}
        <label className="op-inline">
          <input
            type="checkbox"
            checked={reveal}
            onChange={(e) => setReveal(e.target.checked)}
          />
          显示原始内容及其中的凭据
        </label>
        <footer className="op-edit-actions">
          <Button
            autoFocus
            variant="outline"
            disabled={saving}
            onClick={cancel}
          >
            取消
          </Button>
          <Button disabled={saving} onClick={apply}>
            {saving ? "正在写入…" : "确认写入"}
          </Button>
        </footer>
      </div>
    </EditDialog>
  );
}

function ConfigFiles({
  sources,
  context,
  queue,
}: {
  sources: Source[];
  context: Context;
  queue: Queue;
}) {
  const [editing, setEditing] = useState<Source | null>(null);
  const [raw, setRaw] = useState("");
  const [error, setError] = useState("");
  return (
    <Panel title="配置来源 · 优先级从低到高">
      <div className="op-rows">
        {sources.map((source) => (
          <article key={source.id} className="op-row">
            <div className="op-row-main">
              <strong>{kinds[source.kind]}</strong>{" "}
              <span className="op-chip muted">
                {source.error
                  ? "读取异常"
                  : source.exists
                    ? "已存在"
                    : "待创建"}
              </span>
              <small title={source.id}>{source.id}</small>
              {source.error && <ErrorText error={source.error} />}
            </div>
            {source.editable && (
              <Button
                variant="outline"
                onClick={async () => {
                  setError("");
                  try {
                    setRaw(
                      await invoke<string>("read_config", {
                        context,
                        id: source.id,
                      }),
                    );
                    setEditing(source);
                  } catch (error) {
                    setError(String(error));
                  }
                }}
              >
                打开文件
              </Button>
            )}
          </article>
        ))}
      </div>
      {editing && (
        <div className="op-stack op-subeditor">
          <code className="op-path">{editing.id}</code>
          <Editor label="原始 JSONC 配置" value={raw} onChange={setRaw} raw />
          <div className="op-actions">
            <Button
              onClick={() =>
                void queue(editing, [], "更新原始配置", { raw }).catch(
                  (error) => setError(String(error)),
                )
              }
            >
              预览修改
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setEditing(null);
                setRaw("");
              }}
            >
              关闭
            </Button>
          </div>
        </div>
      )}
      <ErrorText error={error} />
    </Panel>
  );
}

function Backups({ refresh }: { refresh: () => Promise<void> }) {
  const [backups, setBackups] = useState<Backup[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void invoke<Backup[]>("list_backups").then(setBackups, (error) =>
      setError(String(error)),
    );
  }, []);
  return (
    <Panel title="配置变更记录">
      {!backups.length && <div className="op-empty">暂无备份</div>}
      <div className="op-rows">
        {backups.map((item) => (
          <article key={item.id} className="op-row">
            <div className="op-row-main">
              <strong>
                {new Date(item.createdAt).toLocaleString("zh-CN")}
              </strong>
              <small>{item.path}</small>
            </div>
            <Button
              variant="outline"
              disabled={busy}
              onClick={async () => {
                if (pending !== item.id) {
                  setPending(item.id);
                  return;
                }
                setBusy(true);
                setError("");
                try {
                  await invoke("restore_backup", { id: item.id });
                  setPending("");
                  setBackups(await invoke<Backup[]>("list_backups"));
                  await refresh();
                } catch (error) {
                  setError(String(error));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {pending === item.id ? "确认恢复" : "恢复"}
            </Button>
          </article>
        ))}
      </div>
      <ErrorText error={error} />
    </Panel>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
