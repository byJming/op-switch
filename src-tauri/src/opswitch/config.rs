use crate::jsonc_document::JsoncDocument;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;

type Result<T> = std::result::Result<T, String>;
const SCHEMA: &str = "https://opencode.ai/config.json";
const CLI_SCHEMA: &str = "https://opencode.ai/v2/cli.json";

#[derive(Default)]
pub struct Writes(Mutex<()>);

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    project: Option<PathBuf>,
}

fn global() -> Result<PathBuf> {
    if let Some(root) = env::var_os("OPENCODE_CONFIG_DIR").filter(|value| !value.is_empty()) {
        return Ok(root.into());
    }
    if let Some(root) = env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
    {
        return Ok(root.join("opencode"));
    }
    Ok(dirs::home_dir()
        .ok_or("无法识别用户目录")?
        .join(".config/opencode"))
}

fn cli_path() -> Result<PathBuf> {
    Ok(global()?.join("cli.json"))
}

pub(super) fn project(context: &Context) -> Result<Option<PathBuf>> {
    context
        .project
        .as_ref()
        .map(|path| {
            if !path.is_absolute() || !path.is_dir() {
                return Err("请选择存在的项目目录".into());
            }
            fs::canonicalize(path)
                .map_err(fs_error)
                .map(|p| p.simplified())
        })
        .transpose()
}

trait SimplifiedPath {
    fn simplified(self) -> PathBuf;
}

impl SimplifiedPath for PathBuf {
    fn simplified(self) -> PathBuf {
        #[cfg(windows)]
        if let Some(text) = self.to_str() {
            if let Some(tail) = text.strip_prefix(r"\\?\UNC\") {
                return PathBuf::from(format!(r"\\{tail}"));
            }
            if let Some(tail) = text.strip_prefix(r"\\?\") {
                if tail.as_bytes().get(1) == Some(&b':') {
                    return PathBuf::from(tail);
                }
            }
        }
        self
    }
}

fn fs_error(error: io::Error) -> String {
    error.to_string()
}

fn read(path: &Path) -> Result<Option<String>> {
    match fs::read_to_string(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("{}: {error}", path.display())),
    }
}

fn fingerprint(source: Option<&str>) -> String {
    source
        .map(|text| format!("{:x}", Sha256::digest(text.as_bytes())))
        .unwrap_or_else(|| "missing".into())
}

fn document(source: &str) -> Result<JsoncDocument> {
    JsoncDocument::parse(source.strip_prefix('\u{feff}').unwrap_or(source))
        .map_err(|error| error.to_string())
}

fn document_result(source: &str, document: &JsoncDocument) -> Result<String> {
    let result = document
        .validated_source()
        .map_err(|error| error.to_string())?;
    if source.starts_with('\u{feff}') {
        return Ok(format!("\u{feff}{result}"));
    }
    Ok(result)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    id: String,
    kind: &'static str,
    exists: bool,
    editable: bool,
    revision: String,
    config: Option<Value>,
    error: Option<String>,
}

#[derive(Clone)]
struct Candidate {
    path: PathBuf,
    kind: &'static str,
    editable: bool,
}

fn add_configs(
    sources: &mut Vec<Candidate>,
    directory: &Path,
    kind: &'static str,
    editable: bool,
    include_new: bool,
) {
    for extension in ["json", "jsonc"] {
        let path = directory.join(format!("opencode.{extension}"));
        if path.exists() || include_new {
            if let Some(index) = sources.iter().position(|source| source.path == path) {
                sources.remove(index);
            }
            sources.push(Candidate {
                path,
                kind,
                editable,
            });
        }
    }
}

fn candidates(context: &Context) -> Result<Vec<Candidate>> {
    let global = global()?;
    let mut sources = Vec::new();
    add_configs(&mut sources, &global, "global", true, true);
    if let Some(file) = env::var_os("OPENCODE_CONFIG").filter(|value| !value.is_empty()) {
        sources.push(Candidate {
            path: file.into(),
            kind: "explicit",
            editable: false,
        });
    }
    if let Some(project) = project(context)? {
        let ancestors: Vec<_> = project.ancestors().collect();
        for nested in [false, true] {
            for &dir in ancestors.iter().rev() {
                let dir = if nested {
                    dir.join(".opencode")
                } else {
                    dir.to_path_buf()
                };
                if dir != global {
                    let selected = dir == project || dir == project.join(".opencode");
                    add_configs(
                        &mut sources,
                        &dir,
                        "project",
                        selected || dir.is_dir(),
                        selected,
                    );
                }
            }
        }
    }
    Ok(sources)
}

fn managed_directory() -> PathBuf {
    if cfg!(windows) {
        PathBuf::from(env::var_os("ProgramData").unwrap_or_else(|| r"C:\ProgramData".into()))
            .join("opencode")
    } else if cfg!(target_os = "macos") {
        "/Library/Application Support/opencode".into()
    } else {
        "/etc/opencode".into()
    }
}

fn source_from_text(
    id: String,
    kind: &'static str,
    editable: bool,
    text: Result<Option<String>>,
) -> Source {
    let (exists, revision, config, error) = match text {
        Ok(Some(text)) => match document(&text) {
            Ok(doc) => (
                true,
                fingerprint(Some(&text)),
                Some(doc.value().clone()),
                None,
            ),
            Err(error) => (true, fingerprint(Some(&text)), None, Some(error)),
        },
        Ok(None) => (false, fingerprint(None), None, None),
        Err(error) => (true, String::new(), None, Some(error)),
    };
    Source {
        id,
        kind,
        exists,
        editable,
        revision,
        config,
        error,
    }
}

#[tauri::command]
pub fn inspect_config(context: Context) -> Result<Vec<Source>> {
    let mut sources: Vec<_> = candidates(&context)?
        .into_iter()
        .map(|candidate| {
            source_from_text(
                candidate.path.to_string_lossy().into(),
                candidate.kind,
                candidate.editable,
                read(&candidate.path),
            )
        })
        .collect();
    if let Ok(content) = env::var("OPENCODE_CONFIG_CONTENT") {
        sources.push(source_from_text(
            "OPENCODE_CONFIG_CONTENT".into(),
            "inline",
            false,
            Ok(Some(content)),
        ));
    }
    let mut managed = Vec::new();
    add_configs(&mut managed, &managed_directory(), "managed", false, false);
    for candidate in managed {
        sources.push(source_from_text(
            candidate.path.to_string_lossy().into(),
            "managed",
            false,
            read(&candidate.path),
        ));
    }
    let cli = cli_path()?;
    sources.push(source_from_text(
        cli.to_string_lossy().into(),
        "cli",
        true,
        read(&cli),
    ));
    Ok(sources)
}

fn target(context: &Context, id: &Path) -> Result<Candidate> {
    if id == cli_path()? {
        return Ok(Candidate {
            path: id.into(),
            kind: "cli",
            editable: true,
        });
    }
    candidates(context)?
        .into_iter()
        .find(|source| source.editable && source.path == id)
        .ok_or_else(|| "目标文件不在所选配置范围".into())
}

#[tauri::command]
pub fn read_config(context: Context, id: PathBuf) -> Result<String> {
    let candidate = target(&context, &id)?;
    let schema = if candidate.kind == "cli" {
        CLI_SCHEMA
    } else {
        SCHEMA
    };
    Ok(read(&candidate.path)?.unwrap_or_else(|| format!("{{\n  \"$schema\": \"{schema}\"\n}}\n")))
}

#[derive(Deserialize)]
pub struct Change {
    path: Vec<String>,
    #[serde(default)]
    remove: bool,
    #[serde(default)]
    value: Value,
}

fn patch(config: &mut Value, change: Change) -> Result<()> {
    let (key, parents) = change.path.split_last().ok_or("修改路径为空")?;
    let mut current = config;
    for part in parents {
        let object = current
            .as_object_mut()
            .ok_or_else(|| format!("{part} 的上一级不是配置对象"))?;
        if change.remove && !object.contains_key(part) {
            return Ok(());
        }
        current = object.entry(part.clone()).or_insert_with(|| json!({}));
    }
    let object = current.as_object_mut().ok_or("目标的上一级不是配置对象")?;
    if change.remove {
        object.shift_remove(key);
    } else {
        object.insert(key.clone(), change.value);
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct Edit {
    context: Context,
    id: PathBuf,
    revision: String,
    changes: Vec<Change>,
    raw: Option<String>,
}

#[derive(Serialize)]
pub struct Preview {
    before: Option<String>,
    after: String,
    revision: String,
}

fn prepare(edit: Edit) -> Result<(PathBuf, Preview)> {
    let candidate = target(&edit.context, &edit.id)?;
    let before = read(&candidate.path)?;
    if fingerprint(before.as_deref()) != edit.revision {
        return Err("配置已被其他程序修改，请刷新后重试".into());
    }
    let after = if let Some(raw) = edit.raw {
        document(&raw)?;
        raw
    } else {
        let schema = if candidate.kind == "cli" {
            CLI_SCHEMA
        } else {
            SCHEMA
        };
        let initial = format!("{{\n  \"$schema\": \"{schema}\"\n}}\n");
        let source = before.as_deref().unwrap_or(&initial);
        let mut doc = document(source)?;
        let mut desired = doc.value().clone();
        for change in edit.changes {
            if change
                .path
                .first()
                .is_some_and(|key| doc.root_key_count(key).unwrap_or(0) > 1)
            {
                return Err("配置含有重复字段，请先在原始编辑器中处理".into());
            }
            patch(&mut desired, change)?;
        }
        doc.apply(&desired).map_err(|error| error.to_string())?;
        document_result(source, &doc)?
    };
    Ok((
        candidate.path,
        Preview {
            before,
            revision: fingerprint(Some(&after)),
            after,
        },
    ))
}

#[tauri::command]
pub fn preview_config(edit: Edit) -> Result<Preview> {
    prepare(edit).map(|(_, preview)| preview)
}

fn resolved_target(path: &Path) -> Result<PathBuf> {
    match fs::canonicalize(path) {
        Ok(resolved) => Ok(resolved),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            // Refuse a dangling final symlink instead of replacing the link.
            if fs::symlink_metadata(path).is_ok() {
                return Err(error.to_string());
            }
            Ok(path.to_path_buf())
        }
        Err(error) => Err(error.to_string()),
    }
}

fn write(path: &Path, data: &str) -> Result<()> {
    let actual = resolved_target(path)?;
    let parent = actual.parent().ok_or("文件没有上级目录")?;
    fs::create_dir_all(parent).map_err(fs_error)?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(fs_error)?;
    if let Ok(metadata) = fs::metadata(&actual) {
        file.as_file()
            .set_permissions(metadata.permissions())
            .map_err(fs_error)?;
    }
    file.write_all(data.as_bytes()).map_err(fs_error)?;
    file.as_file().sync_all().map_err(fs_error)?;
    file.persist(&actual).map_err(|error| error.to_string())?;
    Ok(())
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Backup {
    id: String,
    path: PathBuf,
    created_at: String,
    original: Option<String>,
    written_revision: String,
}

fn backup_dir(app: &tauri::AppHandle) -> Result<PathBuf> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join("backups"))
        .map_err(|error| error.to_string())
}

fn commit(
    app: &tauri::AppHandle,
    path: &Path,
    before: Option<String>,
    after: Option<&str>,
) -> Result<()> {
    if before.as_deref() == after {
        return Ok(());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let backup_file = backup_dir(app)?.join(format!("{id}.json"));
    let backup = Backup {
        id,
        path: path.into(),
        original: before,
        created_at: chrono::Utc::now().to_rfc3339(),
        written_revision: fingerprint(after),
    };
    write(
        &backup_file,
        &serde_json::to_string(&backup).map_err(|error| error.to_string())?,
    )?;
    let result = (|| {
        if read(path)? != backup.original {
            return Err("配置已被其他程序修改，请刷新后重试".into());
        }
        match after {
            Some(after) => write(path, after),
            None => fs::remove_file(resolved_target(path)?).map_err(fs_error),
        }
    })();
    if result.is_err() {
        let _ = fs::remove_file(backup_file);
    }
    result
}

#[tauri::command]
pub fn apply_config(
    app: tauri::AppHandle,
    writes: tauri::State<Writes>,
    edit: Edit,
    approval: String,
) -> Result<()> {
    let _guard = writes.0.lock().map_err(|_| "配置写入锁不可用")?;
    let (path, preview) = prepare(edit)?;
    if preview.revision != approval {
        return Err("请重新预览修改".into());
    }
    commit(&app, &path, preview.before, Some(&preview.after))
}

#[tauri::command]
pub fn list_backups(app: tauri::AppHandle) -> Result<Vec<Value>> {
    let directory = backup_dir(&app)?;
    if !directory.exists() {
        return Ok(Vec::new());
    }
    let mut backups = fs::read_dir(directory)
        .map_err(fs_error)?
        .filter_map(|entry| {
            let text = fs::read_to_string(entry.ok()?.path()).ok()?;
            let backup: Backup = serde_json::from_str(&text).ok()?;
            Some(json!({"id": backup.id, "path": backup.path, "createdAt": backup.created_at}))
        })
        .collect::<Vec<_>>();
    backups.sort_by(|left, right| right["createdAt"].as_str().cmp(&left["createdAt"].as_str()));
    Ok(backups)
}

#[tauri::command]
pub fn restore_backup(
    app: tauri::AppHandle,
    writes: tauri::State<Writes>,
    id: String,
) -> Result<()> {
    let _guard = writes.0.lock().map_err(|_| "配置写入锁不可用")?;
    let id = uuid::Uuid::parse_str(&id).map_err(|_| "无效的备份 ID")?;
    let text = read(&backup_dir(&app)?.join(format!("{id}.json")))?.ok_or("找不到备份")?;
    let backup: Backup = serde_json::from_str(&text).map_err(|error| error.to_string())?;
    let before = read(&backup.path)?;
    if fingerprint(before.as_deref()) != backup.written_revision {
        return Err("备份生成后文件已被修改，请先恢复较新的版本或手动处理冲突".into());
    }
    commit(&app, &backup.path, before, backup.original.as_deref())
}

#[derive(Serialize)]
pub struct Definition {
    name: String,
    source: &'static str,
    enabled: bool,
}

fn definition_root(context: &Context, scope: &str) -> Result<PathBuf> {
    match scope {
        "global" => global(),
        "project" => Ok(project(context)?.ok_or("未选择项目")?.join(".opencode")),
        _ => Err("无效的作用域".into()),
    }
}

fn simple_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 80
        && name
            .bytes()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, b'-' | b'_'))
        && !matches!(
            name.to_ascii_uppercase().as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        )
}

const DISABLED_SKILLS: &str = ".opswitch-disabled";

fn skill_path(directory: &Path, name: &str) -> Option<PathBuf> {
    let entry = directory.join(name).join("SKILL.md");
    if entry.is_file() {
        return Some(entry);
    }
    let flat = directory.join(name).with_extension("md");
    (name.split('/').count() == 1 && flat.is_file()).then_some(flat)
}

fn definition_path(context: &Context, scope: &str, kind: &str, name: &str) -> Result<PathBuf> {
    let root = definition_root(context, scope)?;
    if kind == "instructions" {
        return if scope == "project" {
            Ok(project(context)?.ok_or("未选择项目")?.join("AGENTS.md"))
        } else {
            Ok(root.join("AGENTS.md"))
        };
    }
    let relative = Path::new(name);
    let safe = relative.components().all(
        |part| matches!(part, Component::Normal(name) if name.to_str().is_some_and(simple_name)),
    );
    if !safe || name.is_empty() || name.contains('\\') {
        return Err("名称只能使用字母、数字、下划线、短横线或目录分隔符".into());
    }
    match kind {
        "agents" | "commands" => Ok(root.join(kind).join(name).with_extension("md")),
        "skills" if relative.components().count() <= 6 => {
            let directory = root.join(kind);
            Ok(skill_path(&directory, name)
                .or_else(|| skill_path(&directory.join(DISABLED_SKILLS), name))
                .unwrap_or_else(|| directory.join(name).join("SKILL.md")))
        }
        "themes" if simple_name(name) => Ok(if scope == "global" {
            cli_path()?.with_file_name("themes")
        } else {
            root.join("themes")
        }
        .join(name)
        .with_extension("json")),
        _ => Err("无效的定义类型或名称".into()),
    }
}

fn collect_markdown(root: &Path, directory: &Path, results: &mut Vec<Definition>, depth: usize) {
    if depth > 8 {
        return;
    }
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() {
            collect_markdown(root, &path, results, depth + 1);
        } else if path.extension().is_some_and(|ext| ext == "md") {
            if let Ok(relative) = path.strip_prefix(root) {
                let name = relative
                    .with_extension("")
                    .to_string_lossy()
                    .replace('\\', "/");
                if name.split('/').all(simple_name) {
                    results.push(Definition {
                        name,
                        source: "markdown",
                        enabled: true,
                    });
                }
            }
        }
    }
}

fn collect_skills(
    root: &Path,
    directory: &Path,
    enabled: bool,
    depth: usize,
    results: &mut Vec<Definition>,
) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if kind.is_dir()
            && simple_name(name)
            && !name.eq_ignore_ascii_case("node_modules")
            && depth < 6
        {
            if path.join("SKILL.md").is_file() {
                let relative = path
                    .strip_prefix(root)
                    .expect("entry is under the skill root");
                results.push(Definition {
                    name: relative.to_string_lossy().replace('\\', "/"),
                    source: "skill",
                    enabled,
                });
            } else {
                collect_skills(root, &path, enabled, depth + 1, results);
            }
        } else if depth == 0 && kind.is_file() {
            if let Some(id) = name.strip_suffix(".md").filter(|id| simple_name(id)) {
                results.push(Definition {
                    name: id.into(),
                    source: "skill",
                    enabled,
                });
            }
        }
    }
}

#[tauri::command]
pub fn set_skill_enabled(
    writes: tauri::State<Writes>,
    context: Context,
    scope: String,
    name: String,
    enabled: bool,
) -> Result<()> {
    let _guard = writes.0.lock().map_err(|_| "配置写入锁不可用")?;
    if name.is_empty() || !name.split('/').all(simple_name) || name.split('/').count() > 6 {
        return Err("无效的技能名称".into());
    }
    let root = definition_root(&context, &scope)?.join("skills");
    let paused = root.join(DISABLED_SKILLS);
    let (from, to) = if enabled {
        (&paused, &root)
    } else {
        (&root, &paused)
    };
    let Some(file) = skill_path(from, &name) else {
        return if skill_path(to, &name).is_some() {
            Ok(())
        } else {
            Err("技能文件已不存在，请刷新列表".into())
        };
    };
    if skill_path(to, &name).is_some()
        || (from.join(&name).join("SKILL.md").is_file()
            && !name.contains('/')
            && from.join(&name).with_extension("md").is_file())
    {
        return Err("发现同名技能，无法自动切换，请先处理同名文件".into());
    }
    let entry = if file == from.join(&name).join("SKILL.md") {
        from.join(&name)
    } else {
        file.clone()
    };
    let destination = to.join(entry.strip_prefix(from).map_err(|_| "无效的技能路径")?);
    if fs::symlink_metadata(&destination).is_ok() {
        return Err("目标已有同名文件或目录，无法自动切换技能".into());
    }
    // Refuse paths redirected by junctions or links, including an existing storage directory.
    let canonical_root = root.canonicalize().map_err(fs_error)?;
    if entry.canonicalize().map_err(fs_error)?
        != canonical_root.join(entry.strip_prefix(&root).map_err(|_| "无效的技能路径")?)
        || file.canonicalize().map_err(fs_error)?
            != canonical_root.join(file.strip_prefix(&root).map_err(|_| "无效的技能文件")?)
    {
        return Err("链接形式的技能不支持切换".into());
    }
    let parent = destination.parent().ok_or("技能路径缺少上级目录")?;
    let mut current = canonical_root;
    for part in parent
        .strip_prefix(&root)
        .map_err(|_| "无效的技能存放位置")?
        .components()
    {
        current.push(part);
        match fs::create_dir(&current) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(fs_error(error)),
        }
        if current.canonicalize().map_err(fs_error)? != current || !current.is_dir() {
            return Err("技能存放位置包含链接或不是目录".into());
        }
    }
    fs::rename(entry, destination).map_err(fs_error)
}

#[tauri::command]
pub fn list_definitions(context: Context, scope: String, kind: String) -> Result<Vec<Definition>> {
    let root = definition_root(&context, &scope)?;
    let mut results = Vec::new();
    match kind.as_str() {
        "agents" | "commands" => {
            collect_markdown(&root.join(&kind), &root.join(&kind), &mut results, 0)
        }
        "skills" => {
            let directory = root.join("skills");
            collect_skills(&directory, &directory, true, 0, &mut results);
            let paused = directory.join(DISABLED_SKILLS);
            collect_skills(&paused, &paused, false, 0, &mut results);
        }
        "themes" => {
            let directory = if scope == "global" {
                cli_path()?.with_file_name("themes")
            } else {
                root.join("themes")
            };
            if let Ok(entries) = fs::read_dir(directory) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    let found = path.extension().is_some_and(|ext| ext == "json") && path.is_file();
                    if let Some(name) = path
                        .file_stem()
                        .and_then(|name| name.to_str())
                        .filter(|name| found && simple_name(name))
                    {
                        results.push(Definition {
                            name: name.into(),
                            source: "theme",
                            enabled: true,
                        });
                    }
                }
            }
        }
        "instructions" => results.push(Definition {
            name: "AGENTS.md".into(),
            source: "markdown",
            enabled: true,
        }),
        _ => return Err("无效的定义类型".into()),
    }
    results.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(results)
}

#[tauri::command]
pub fn read_definition(
    context: Context,
    scope: String,
    kind: String,
    name: String,
) -> Result<Value> {
    let path = definition_path(&context, &scope, &kind, &name)?;
    let before = read(&path)?;
    Ok(json!({"path": path, "content": before, "revision": fingerprint(before.as_deref())}))
}

#[tauri::command]
pub fn import_skill(
    writes: tauri::State<Writes>,
    context: Context,
    scope: String,
    directory: PathBuf,
) -> Result<String> {
    let _guard = writes.0.lock().map_err(|_| "配置写入锁不可用")?;
    let name = directory
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|name| simple_name(name))
        .ok_or("Skill 目录名称只能使用字母、数字、下划线和短横线")?;
    if !directory.join("SKILL.md").is_file() {
        return Err("所选目录不包含 SKILL.md".into());
    }
    let root = definition_root(&context, &scope)?.join("skills");
    let destination = root.join(name);
    if destination.exists()
        || skill_path(&root, name).is_some()
        || skill_path(&root.join(DISABLED_SKILLS), name).is_some()
    {
        return Err("目标已有同名 Skill".into());
    }
    let source = directory.canonicalize().map_err(fs_error)?;
    fs::create_dir_all(&root).map_err(fs_error)?;
    if root.canonicalize().map_err(fs_error)?.starts_with(&source) {
        return Err("Skill 目录不能包含安装目标".into());
    }
    let staging = tempfile::Builder::new()
        .prefix(".opswitch-import-")
        .tempdir_in(&root)
        .map_err(fs_error)?;
    let content = staging.path().join("content");
    fs::create_dir(&content).map_err(fs_error)?;
    let mut remaining = 64 * 1024 * 1024;
    copy_skill(&source, &content, &mut remaining, 0)?;
    if destination.exists() {
        return Err("目标已有同名 Skill".into());
    }
    fs::rename(content, destination).map_err(fs_error)?;
    Ok(name.to_string())
}

fn copy_skill(source: &Path, destination: &Path, remaining: &mut u64, depth: usize) -> Result<()> {
    if depth > 24 {
        return Err("Skill 目录层级过深".into());
    }
    for entry in fs::read_dir(source).map_err(fs_error)? {
        let entry = entry.map_err(fs_error)?;
        let kind = entry.file_type().map_err(fs_error)?;
        let target = destination.join(entry.file_name());
        if kind.is_dir() {
            fs::create_dir(&target).map_err(fs_error)?;
            copy_skill(&entry.path(), &target, remaining, depth + 1)?;
        } else if kind.is_file() {
            let size = entry.metadata().map_err(fs_error)?.len();
            *remaining = remaining.checked_sub(size).ok_or("Skill 目录大于 64 MB")?;
            fs::copy(entry.path(), target).map_err(fs_error)?;
        } else {
            return Err("Skill 目录包含链接或特殊文件".into());
        }
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct DefinitionEdit {
    context: Context,
    scope: String,
    kind: String,
    name: String,
    revision: String,
    content: Option<String>,
}

#[tauri::command]
pub fn write_definition(
    app: tauri::AppHandle,
    writes: tauri::State<Writes>,
    edit: DefinitionEdit,
) -> Result<()> {
    let _guard = writes.0.lock().map_err(|_| "配置写入锁不可用")?;
    let path = definition_path(&edit.context, &edit.scope, &edit.kind, &edit.name)?;
    let before = read(&path)?;
    if fingerprint(before.as_deref()) != edit.revision {
        return Err("文件已被其他程序修改，请刷新后重试".into());
    }
    if edit.kind == "themes" {
        if let Some(content) = &edit.content {
            let theme: Value = serde_json::from_str(content).map_err(|error| error.to_string())?;
            if !theme["base"].is_object()
                || !(theme["light"].is_object() || theme["dark"].is_object())
            {
                return Err("CLI 主题应包含 base 和至少一种模式".into());
            }
        }
    }
    commit(&app, &path, before, edit.content.as_deref())
}

const DESKTOP_THEME_PREFIX: &str = "const { Plugin, Theme } = require('@opencode/plugin/gui');\nmodule.exports = { default: Plugin.define({ setup(ctx) { ctx.add(Theme, ";
const DESKTOP_THEME_SUFFIX: &str = "); } }) };\n";

fn desktop_theme_directory(app: &tauri::AppHandle, id: &str) -> Result<PathBuf> {
    if !simple_name(id) {
        return Err("无效的主题 ID".into());
    }
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("theme-plugins")
        .join(id))
}

fn desktop_theme_package(directory: &Path) -> Result<String> {
    url::Url::from_directory_path(directory)
        .map(|url| url.to_string())
        .map_err(|_| "无法生成桌面主题插件路径".into())
}

#[tauri::command]
pub fn read_desktop_theme(app: tauri::AppHandle, id: String) -> Result<Value> {
    let directory = desktop_theme_directory(&app, &id)?;
    let content = read(&directory.join("gui-experimental.cjs"))?;
    let theme = content
        .as_deref()
        .map(|bundle| {
            bundle
                .strip_prefix(DESKTOP_THEME_PREFIX)
                .and_then(|value| value.strip_suffix(DESKTOP_THEME_SUFFIX))
                .and_then(|value| serde_json::from_str::<Value>(value).ok())
                .ok_or("无法从现有插件读取主题配色")
        })
        .transpose()?;
    Ok(
        serde_json::json!({ "package": desktop_theme_package(&directory)?, "revision": fingerprint(content.as_deref()), "theme": theme }),
    )
}

#[tauri::command]
pub fn install_desktop_theme(
    app: tauri::AppHandle,
    writes: tauri::State<Writes>,
    theme: Value,
    revision: Option<String>,
) -> Result<String> {
    let _guard = writes.0.lock().map_err(|_| "配置写入锁不可用")?;
    let id = theme["id"].as_str().ok_or("无效的主题 ID")?;
    let directory = desktop_theme_directory(&app, id)?;
    if theme["name"]
        .as_str()
        .is_none_or(|name| name.trim().is_empty())
    {
        return Err("请输入主题名称".into());
    }
    for mode in ["light", "dark"] {
        let palette = theme[mode]["palette"].as_object().ok_or("缺少主题配色")?;
        for token in [
            "neutral", "ink", "primary", "success", "warning", "error", "info",
        ] {
            let color = palette
                .get(token)
                .and_then(Value::as_str)
                .unwrap_or_default();
            if color.len() != 7
                || !color.starts_with('#')
                || !color[1..].bytes().all(|byte| byte.is_ascii_hexdigit())
            {
                return Err(format!("无效的 {mode}.{token} 颜色"));
            }
        }
    }
    let json = serde_json::to_string(&theme).map_err(|error| error.to_string())?;
    let bundle_path = directory.join("gui-experimental.cjs");
    let before = read(&bundle_path)?;
    if revision.is_some_and(|value| value != fingerprint(before.as_deref())) {
        return Err("主题已被其他程序修改，请重新载入后再保存".into());
    }
    let package = desktop_theme_package(&directory)?;
    let bundle = format!("{DESKTOP_THEME_PREFIX}{json}{DESKTOP_THEME_SUFFIX}");
    commit(&app, &bundle_path, before, Some(&bundle))?;
    Ok(package)
}
