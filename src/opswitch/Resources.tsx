import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BookOpen,
  Box,
  Globe,
  Pencil,
  Plus,
  Search,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import {
  decodeObject,
  entries,
  migration,
  object,
  printable,
  text,
  type Change,
  type Context,
  type Entry,
  type Source,
} from "./domain";
import {
  Button,
  EditDialog,
  Editor,
  ErrorText,
  Field,
  httpUrl,
  Panel,
} from "./ui";
import { defaults, type Preference } from "./models";
import { ProviderEditor } from "./ProviderEditor";

export type Queue = (
  source: Source,
  changes: Change[],
  title: string,
  options?: {
    warnings?: string[];
    raw?: string;
    onApplied?: () => void;
    beforeApply?: () => Promise<unknown>;
  },
) => Promise<void>;
type Kind = "provider" | "mcp" | "agent" | "command";
const labels: Record<Kind, string> = {
  provider: "供应商",
  mcp: "MCP 服务",
  agent: "代理",
  command: "命令",
};

const mcpEnabled = (entry: Entry) =>
  entry.legacy ? entry.value.enabled !== false : entry.value.disabled !== true;

export function ResourceList({
  kind,
  sources,
  target,
  queue,
  preferences = defaults,
  currentModel,
}: {
  kind: Kind;
  sources: Source[];
  target?: Source;
  queue: Queue;
  preferences?: Preference;
  currentModel?: string;
}) {
  const [editing, setEditing] = useState<Entry | null>(null);
  const [initialModel, setInitialModel] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const rows = entries(sources, kind);
  const label = labels[kind];

  async function request(run: () => Promise<void>) {
    setError("");
    try {
      await run();
    } catch (error) {
      setError(String(error));
    }
  }

  const provider = kind === "provider";
  const mcp = kind === "mcp";
  const activeCount = mcp
    ? new Map(rows.map((row) => [row.id, mcpEnabled(row)]))
    : new Map();
  const close = () => {
    setEditing(null);
    setAdding(false);
  };
  const content = (
    <>
      <div className="op-library-toolbar">
        {(provider || mcp || rows.length > 3) && (
          <label className="op-search">
            <Search size={15} />
            <input
              className="op-resource-search"
              aria-label={`筛选${label}`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={provider ? "搜索供应商或模型" : `搜索${label}`}
            />
          </label>
        )}
        {mcp && (
          <div className="op-tabs" aria-label="MCP 启用状态筛选">
            {[
              ["all", "全部"],
              ["on", "已启用"],
              ["off", "已停用"],
            ].map(([id, title]) => (
              <button
                key={id}
                type="button"
                className={filter === id ? "selected" : ""}
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {title}
              </button>
            ))}
          </div>
        )}
      </div>
      {!rows.length && !adding && (
        <div className="op-empty">
          {mcp
            ? "还没有 MCP 服务。添加远程地址或本地命令来接入工具。"
            : `暂无${label}`}
        </div>
      )}
      <div className={provider || mcp ? "op-provider-grid" : "op-rows"}>
        {rows
          .filter(
            (entry) =>
              !mcp ||
              filter === "all" ||
              mcpEnabled(entry) === (filter === "on"),
          )
          .filter((entry) =>
            `${entry.id} ${text(entry.value.name)} ${
              provider
                ? Object.entries(object(entry.value.models))
                    .map(([id, model]) => `${id} ${text(object(model).name)}`)
                    .join(" ")
                : mcp
                  ? `${text(entry.value.url)} ${Array.isArray(entry.value.command) ? entry.value.command[0] : ""}`
                  : text(entry.value.description)
            }`
              .toLowerCase()
              .includes(search.trim().toLowerCase()),
          )
          .map((entry) => {
            const covered = rows
              .slice(rows.indexOf(entry) + 1)
              .some((next) => next.id === entry.id);
            const models = provider
              ? Object.entries(object(entry.value.models))
              : [];
            const enabled = mcpEnabled(entry);
            const local = entry.value.type === "local";
            const remote = text(entry.value.url);
            const address = remote
              .split(/[?#]/)[0]
              .replace(/(https?:\/\/)[^/]*@/i, "$1");
            const active =
              models.some(([id]) => currentModel === `${entry.id}/${id}`) &&
              !covered;
            const query = search.trim().toLowerCase();
            const rank = (id: string, value: unknown) =>
              `${entry.id}/${id}` === currentModel
                ? 2
                : query &&
                    `${id} ${text(object(value).name)}`
                      .toLowerCase()
                      .includes(query)
                  ? 1
                  : 0;
            const previewModels = [...models]
              .sort(
                ([leftId, left], [rightId, right]) =>
                  rank(rightId, right) - rank(leftId, left),
              )
              .slice(0, 5);
            function edit(model?: string) {
              setAdding(false);
              setInitialModel(model);
              setEditing(entry);
            }
            return (
              <article
                className={
                  provider
                    ? `op-provider-card${active ? " is-current" : ""}`
                    : mcp
                      ? "op-provider-card op-mcp-card"
                      : "op-row"
                }
                key={`${entry.source.id}:${entry.key.join("/")}`}
              >
                {provider && (
                  <div className="op-provider-icon">
                    <Box size={19} strokeWidth={1.65} />
                  </div>
                )}
                {mcp && (
                  <div className="op-provider-icon">
                    {local ? <Terminal size={18} /> : <Globe size={18} />}
                  </div>
                )}
                <div className="op-row-main">
                  <div className="op-provider-title">
                    <strong>{text(entry.value.name) || entry.id}</strong>
                    {(!mcp || entry.legacy) && (
                      <span className="op-chip">
                        {entry.legacy ? "V1" : "V2"}
                      </span>
                    )}
                    {covered && <span className="op-chip muted">已覆盖</span>}
                  </div>
                  <small title={entry.source.id}>
                    {provider
                      ? `${entry.id} · ${entry.source.kind === "project" ? "项目" : "全局"} · ${models.length} 个模型`
                      : mcp
                        ? `${local ? "本地命令" : "远程 HTTP"} · ${entry.source.kind === "project" ? "项目" : entry.source.kind === "global" ? "全局" : "外部配置"}`
                        : text(entry.value.description) || entry.source.id}
                  </small>
                  {mcp && (
                    <small
                      title={
                        local
                          ? String(
                              Array.isArray(entry.value.command)
                                ? entry.value.command[0]
                                : "",
                            )
                          : address
                      }
                    >
                      {local
                        ? String(
                            Array.isArray(entry.value.command)
                              ? entry.value.command[0]
                              : "",
                          )
                        : address}
                    </small>
                  )}
                  {models.length > 0 && (
                    <div className="op-model-actions">
                      {previewModels.map(([model, value]) => (
                        <button
                          type="button"
                          key={model}
                          disabled={!entry.source.editable}
                          className={
                            active && currentModel === `${entry.id}/${model}`
                              ? "is-current"
                              : ""
                          }
                          onClick={() => edit(model)}
                          title={`配置 ${model}`}
                        >
                          {object(object(value).body).service_tier ===
                            "priority" && <Zap size={12} aria-label="Fast" />}
                          <span>{text(object(value).name) || model}</span>
                        </button>
                      ))}
                      {models.length > previewModels.length &&
                        entry.source.editable && (
                          <button type="button" onClick={() => edit()}>
                            查看全部 {models.length} 个模型
                          </button>
                        )}
                    </div>
                  )}
                </div>
                {(entry.source.editable || mcp) && (
                  <div className="op-actions op-provider-actions">
                    {mcp && (
                      <label className="op-state-toggle">
                        <span>{enabled ? "已启用" : "已停用"}</span>
                        <Switch
                          aria-label={`${entry.id} 启用`}
                          title={covered ? "由优先级更高的配置决定" : undefined}
                          checked={enabled}
                          disabled={covered || !entry.source.editable}
                          onCheckedChange={(checked) =>
                            void request(() =>
                              queue(
                                entry.source,
                                [
                                  {
                                    path: [
                                      ...entry.key,
                                      entry.legacy ? "enabled" : "disabled",
                                    ],
                                    value: entry.legacy ? checked : !checked,
                                  },
                                ],
                                `${checked ? "启用" : "停用"} ${entry.id}`,
                              ),
                            )
                          }
                        />
                      </label>
                    )}
                    {entry.source.editable && (
                      <>
                        <Button
                          variant="neutral"
                          size="compact"
                          onClick={() => edit()}
                        >
                          <Pencil size={13} /> 编辑
                        </Button>
                        {entry.legacy && (
                          <Button
                            variant="quiet"
                            size="compact"
                            onClick={() =>
                              void request(() => {
                                const proposal = migration(entry);
                                return queue(
                                  entry.source,
                                  proposal.changes,
                                  `迁移 ${entry.id} 到 V2`,
                                  { warnings: proposal.warnings },
                                );
                              })
                            }
                          >
                            转 V2
                          </Button>
                        )}
                        <Button
                          variant="quiet"
                          size="icon-compact"
                          aria-label={`移除 ${entry.id}`}
                          title="移除"
                          onClick={() =>
                            void request(() =>
                              queue(
                                entry.source,
                                [{ path: entry.key, remove: true }],
                                `移除 ${entry.id}`,
                                {
                                  warnings: [
                                    "移除此声明后，同名的较低优先级声明可能重新生效。",
                                  ],
                                },
                              ),
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </article>
            );
          })}
      </div>
      {(editing || adding) && (
        <EditDialog
          title={editing ? `编辑 ${editing.id}` : `新建${label}`}
          description={editing?.source.id ?? target?.id}
          close={close}
        >
          {provider && editing ? (
            <ProviderEditor
              key={`${editing.source.id}:${editing.id}`}
              entry={editing}
              initialModel={initialModel}
              preferences={preferences}
              queue={queue}
              close={close}
            />
          ) : (
            <ResourceEditor
              key={editing?.id ?? "new"}
              kind={kind}
              entry={editing}
              target={editing?.source ?? target}
              close={close}
              queue={queue}
            />
          )}
        </EditDialog>
      )}
      <ErrorText error={error} />
    </>
  );

  return provider ? (
    content
  ) : (
    <Panel
      title={
        mcp
          ? `${activeCount.size} 个服务 · ${[...activeCount.values()].filter(Boolean).length} 个已启用`
          : `已配置的${label}`
      }
      action={
        <Button
          variant="outline"
          disabled={!target}
          onClick={() => {
            setEditing(null);
            setAdding(true);
          }}
        >
          <Plus size={15} />
          添加{label}
        </Button>
      }
    >
      {content}
    </Panel>
  );
}

function ResourceEditor({
  kind,
  entry,
  target,
  close,
  queue,
}: {
  kind: Kind;
  entry: Entry | null;
  target?: Source;
  close: () => void;
  queue: Queue;
}) {
  const [id, setId] = useState(entry?.id ?? "");
  const [transport, setTransport] = useState(
    entry?.value.type === "local" ? "local" : "remote",
  );
  const [location, setLocation] = useState(text(entry?.value.url));
  const initialCommand = Array.isArray(entry?.value.command)
    ? entry.value.command
    : [];
  const [executable, setExecutable] = useState(text(initialCommand[0]));
  const [args, setArgs] = useState(() =>
    initialCommand.slice(1).map(text).join("\n"),
  );
  const [cwd, setCwd] = useState(text(entry?.value.cwd));
  const [disabled, setDisabled] = useState(
    entry?.legacy
      ? entry.value.enabled === false
      : entry?.value.disabled === true,
  );
  const [error, setError] = useState("");
  const [data, setData] = useState(printable(entry?.value ?? {}));
  const [advanced, setAdvanced] = useState(false);
  const initial = entry?.value ?? {};
  const promptKey =
    kind === "command" ? "template" : entry?.legacy ? "prompt" : "system";
  const [description, setDescription] = useState(text(initial.description));
  const [prompt, setPrompt] = useState(text(initial[promptKey]));
  const [model, setModel] = useState(text(initial.model));
  const [mode, setMode] = useState(text(initial.mode));
  const [agent, setAgent] = useState(text(initial.agent));

  async function submit() {
    if (!target) return;
    setError("");
    try {
      const name = id.trim();
      if (!name || !/^[\w.-]+$/.test(name))
        throw new Error("请输入有效的条目 ID");
      const path =
        entry?.key ??
        (kind === "mcp" ? ["mcp", "servers", name] : [`${kind}s`, name]);
      if (
        !entry &&
        path.reduce<unknown>(
          (parent, key) => object(parent)[key],
          target.config,
        ) !== undefined
      )
        throw new Error("该条目已存在");
      const value = advanced ? decodeObject(data) : { ...initial };
      if (kind === "mcp" && !advanced) {
        if (transport !== entry?.value.type) {
          for (const key of [
            "command",
            "environment",
            "cwd",
            "url",
            "oauth",
            "headers",
          ])
            delete value[key];
        }
        value.type = transport;
        if (transport === "local") {
          if (!executable.trim()) throw new Error("请输入启动程序，例如 npx。");
          const originalArgs = initialCommand.slice(1);
          value.command = [
            executable.trim(),
            ...(args === originalArgs.map(text).join("\n")
              ? originalArgs
              : args
                ? args.split(/\r?\n/)
                : []),
          ];
          if (!entry?.legacy) {
            if (cwd.trim()) value.cwd = cwd.trim();
            else delete value.cwd;
          }
        } else {
          const url = httpUrl(location, "服务地址");
          value.url = url.toString();
        }
        if (entry?.legacy) value.enabled = !disabled;
        else value.disabled = disabled;
      }
      if (kind !== "mcp" && !advanced) {
        const common = { description, [promptKey]: prompt, model };
        const fields =
          kind === "command" ? { ...common, agent } : { ...common, mode };
        for (const [key, item] of Object.entries(fields)) {
          if (
            initial[key] !== undefined &&
            typeof initial[key] !== "string" &&
            !item
          )
            continue;
          if (item.trim()) value[key] = item.trim();
          else delete value[key];
        }
        if (kind === "command" && !text(value.template).trim())
          throw new Error("请输入命令的提示词模板。");
      }
      await queue(
        target,
        [{ path, value }],
        `${entry ? "编辑" : "添加"} ${name}`,
        { onApplied: close },
      );
    } catch (error) {
      setError(String(error));
    }
  }

  return (
    <form
      className="op-stack op-subeditor"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field
        label={
          kind === "mcp"
            ? "服务名称"
            : kind === "command"
              ? "命令名称"
              : "代理名称"
        }
      >
        <input
          value={id}
          disabled={!!entry}
          onChange={(event) => setId(event.target.value)}
          required
          placeholder={
            kind === "mcp"
              ? "例如 context7"
              : kind === "command"
                ? "例如 review"
                : "例如 reviewer"
          }
        />
      </Field>
      <label className="op-inline">
        <input
          type="checkbox"
          checked={advanced}
          onChange={(event) => setAdvanced(event.target.checked)}
        />
        高级 JSON
      </label>
      {advanced ? (
        <Editor value={data} onChange={setData} label="条目 JSON" />
      ) : kind !== "mcp" ? (
        <>
          <Field label="说明">
            <input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <div className="op-grid two">
            <Field label="模型（可选）">
              <input
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder={
                  typeof initial.model === "object"
                    ? "已配置模型对象，留空保留"
                    : "供应商/模型#档位"
                }
              />
            </Field>
            {kind === "agent" ? (
              <Field label="代理角色">
                <select
                  value={mode}
                  onChange={(event) => setMode(event.target.value)}
                >
                  <option value="">使用默认角色</option>
                  <option value="primary">主代理</option>
                  <option value="subagent">子代理</option>
                  <option value="all">两者皆可</option>
                </select>
              </Field>
            ) : (
              <Field label="指定代理（可选）">
                <input
                  value={agent}
                  onChange={(event) => setAgent(event.target.value)}
                />
              </Field>
            )}
          </div>
          <Field label={kind === "agent" ? "系统提示词" : "命令模板"}>
            <textarea
              rows={7}
              value={prompt}
              required={kind === "command"}
              placeholder={
                kind === "command"
                  ? "可以用 $ARGUMENTS 引用命令参数"
                  : undefined
              }
              onChange={(event) => setPrompt(event.target.value)}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label="连接方式">
            <select
              value={transport}
              onChange={(event) => {
                setTransport(event.target.value);
              }}
            >
              <option value="remote">远程 HTTP</option>
              <option value="local">本地命令（stdio）</option>
            </select>
          </Field>
          {transport === "local" ? (
            <>
              <Field label="启动程序">
                <input
                  required
                  value={executable}
                  placeholder="例如 npx 或可执行文件路径"
                  onChange={(event) => setExecutable(event.target.value)}
                />
              </Field>
              <Field label="启动参数（每行一个）">
                <textarea
                  rows={4}
                  value={args}
                  placeholder={"-y\n@modelcontextprotocol/server-everything"}
                  onChange={(event) => setArgs(event.target.value)}
                />
              </Field>
              {!entry?.legacy && (
                <Field label="工作目录（可选）">
                  <input
                    value={cwd}
                    onChange={(event) => setCwd(event.target.value)}
                  />
                </Field>
              )}
            </>
          ) : (
            <Field label="服务地址">
              <input
                required
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="https://example.com/mcp"
              />
            </Field>
          )}
          <label className="op-inline">
            <Switch
              checked={!disabled}
              onCheckedChange={(checked) => setDisabled(!checked)}
            />
            启用服务
          </label>
        </>
      )}
      <div className="op-actions">
        <Button type="submit">预览</Button>
        <Button type="button" variant="outline" onClick={close}>
          取消
        </Button>
      </div>
      <ErrorText error={error} />
    </form>
  );
}

type Definition = { name: string; source: string; enabled: boolean };
type DefinitionData = {
  path: string;
  content: string | null;
  revision: string;
};

export function Definitions({
  context,
  scope,
  kind,
}: {
  context: Context;
  scope: string;
  kind: string;
}) {
  const [list, setList] = useState<Definition[]>([]);
  const [name, setName] = useState(kind === "instructions" ? "AGENTS.md" : "");
  const [loaded, setLoaded] = useState<
    (DefinitionData & { name: string }) | null
  >(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [toggling, setToggling] = useState(false);
  const skills = kind === "skills";

  async function toggleSkill(item: Definition, enabled: boolean) {
    setToggling(true);
    setError("");
    setNotice("");
    try {
      await invoke("set_skill_enabled", {
        context,
        scope,
        name: item.name,
        enabled,
      });
      setList(
        await invoke<Definition[]>("list_definitions", {
          context,
          scope,
          kind,
        }),
      );
      if (loaded?.name === item.name) await load(item.name);
      setNotice(`${item.name} 已${enabled ? "启用" : "停用"}`);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setToggling(false);
    }
  }

  useEffect(() => {
    let valid = true;
    void invoke<Definition[]>("list_definitions", {
      context,
      scope,
      kind,
    }).then(
      (items) => {
        if (valid) setList(items);
      },
      (error) => {
        if (valid) setError(String(error));
      },
    );
    return () => {
      valid = false;
    };
  }, [context, scope, kind]);

  async function load(item: string) {
    setName(item);
    setError("");
    setNotice("");
    setConfirmDelete(false);
    try {
      const data = await invoke<DefinitionData>("read_definition", {
        context,
        scope,
        kind,
        name: item,
      });
      setLoaded({ ...data, name: item });
      setValue(
        data.content ??
          (kind === "skills"
            ? `---\nname: ${item}\ndescription: \n---\n\n`
            : ""),
      );
    } catch (error) {
      setError(String(error));
    }
  }

  async function save(content: string | null) {
    if (!loaded) return;
    setError("");
    try {
      await invoke("write_definition", {
        edit: {
          context,
          scope,
          kind,
          name: loaded.name,
          revision: loaded.revision,
          content,
        },
      });
      setList(
        await invoke<Definition[]>("list_definitions", {
          context,
          scope,
          kind,
        }),
      );
      await load(loaded.name);
      setNotice(content === null ? "已移除" : "已保存，可从备份恢复");
    } catch (error) {
      setError(String(error));
    }
  }

  return (
    <Panel
      title={
        (
          {
            themes: "自定义 CLI 主题文件",
            skills: "技能文件",
            agents: "Markdown 代理",
            commands: "Markdown 命令",
            instructions: "AGENTS.md",
          } as Record<string, string>
        )[kind]
      }
      action={
        kind === "skills" && (
          <Button
            variant="outline"
            onClick={async () => {
              try {
                const directory = await open({ directory: true });
                if (!directory || Array.isArray(directory)) return;
                const imported = await invoke<string>("import_skill", {
                  context,
                  scope,
                  directory,
                });
                setList(
                  await invoke<Definition[]>("list_definitions", {
                    context,
                    scope,
                    kind,
                  }),
                );
                await load(imported);
                setNotice(`已导入 ${imported} 及其附带文件`);
              } catch (error) {
                setError(String(error));
              }
            }}
          >
            <Plus size={15} />
            导入技能目录
          </Button>
        )
      }
    >
      <div className="op-stack">
        {skills && (
          <div className="op-library-toolbar">
            <label className="op-search">
              <Search size={15} />
              <input
                type="search"
                value={search}
                aria-label="搜索技能"
                placeholder="搜索技能"
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <div className="op-tabs" aria-label="技能启用状态筛选">
              {[
                ["all", "全部"],
                ["on", "已启用"],
                ["off", "已停用"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  className={filter === id ? "selected" : ""}
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className={skills ? "op-provider-grid" : "op-actions"}>
          {list
            .filter(
              ({ name, enabled }) =>
                !skills ||
                (name.toLowerCase().includes(search.trim().toLowerCase()) &&
                  (filter === "all" || enabled === (filter === "on"))),
            )
            .map((item, index) =>
              skills ? (
                <article
                  className="op-provider-card op-skill-card"
                  key={`${item.name}:${item.enabled}:${index}`}
                >
                  <div className="op-provider-icon">
                    <BookOpen size={18} />
                  </div>
                  <div className="op-row-main">
                    <strong>{item.name}</strong>
                    <small>
                      {scope === "project" ? "项目技能" : "全局技能"}
                    </small>
                  </div>
                  <div className="op-actions op-provider-actions">
                    <label className="op-state-toggle">
                      <span>{item.enabled ? "已启用" : "已停用"}</span>
                      <Switch
                        aria-label={`${item.name} 启用`}
                        checked={item.enabled}
                        disabled={toggling}
                        onCheckedChange={(enabled) =>
                          void toggleSkill(item, enabled)
                        }
                      />
                    </label>
                    <Button
                      variant="ghost"
                      size="compact"
                      onClick={() => void load(item.name)}
                    >
                      <Pencil size={13} />
                      编辑
                    </Button>
                  </div>
                </article>
              ) : (
                <Button
                  variant="outline"
                  key={item.name}
                  onClick={() => void load(item.name)}
                >
                  {item.name}
                </Button>
              ),
            )}
          {kind === "instructions" && !list.length && (
            <Button variant="outline" onClick={() => void load("AGENTS.md")}>
              打开或新建 AGENTS.md
            </Button>
          )}
        </div>
        {skills && !list.length && (
          <div className="op-empty">
            暂无{scope === "global" ? "全局" : "项目"}技能文件
          </div>
        )}
        {kind !== "instructions" && (
          <form
            className="op-actions"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim()) void load(name.trim());
            }}
          >
            <input
              aria-label="文件名称"
              placeholder="名称"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <Button variant="outline" type="submit">
              打开或新建
            </Button>
          </form>
        )}
        {loaded && (
          <>
            <code className="op-path">{loaded.path}</code>
            {kind === "themes" ? (
              <Editor value={value} onChange={setValue} label="CLI 主题 JSON" />
            ) : (
              <textarea
                aria-label="Markdown 内容"
                className="op-monospace"
                rows={11}
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            )}
            <div className="op-actions">
              <Button onClick={() => void save(value)}>保存</Button>
              {loaded.content !== null && (
                <Button
                  variant="outline"
                  onClick={() =>
                    confirmDelete ? void save(null) : setConfirmDelete(true)
                  }
                >
                  {confirmDelete ? "确认移除文件" : "移除文件"}
                </Button>
              )}
            </div>
          </>
        )}
        {notice && <p role="status">{notice}</p>}
        <ErrorText error={error} />
      </div>
    </Panel>
  );
}
