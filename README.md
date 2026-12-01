# OP Switch

**为 OpenCode V2 打造的 Windows 配置管理器。** 用图形界面切换模型、管理 MCP 和技能，在写入前查看改动，并在需要时从备份恢复。

[下载 Windows x64 安装包](https://github.com/byJming/op-switch/releases/latest) · [反馈问题](https://github.com/byJming/op-switch/issues)

![OP Switch 的供应商与模型页面：管理全局与项目配置、调整默认模型](docs/screenshots/providers.png)

## 安装与开始使用

1. 在 [Releases](https://github.com/byJming/op-switch/releases/latest) 的 **Assets** 中下载 `OP-Switch_*_x64-setup.exe`。安装器适用于 Windows 10/11 x64，默认创建桌面快捷方式，可取消勾选。
2. 启动 OP Switch。编辑通用设置时选「全局」；只改一个项目时选「项目」，并选择项目目录。
3. 在「供应商与模型」里点击「添加供应商」，填入端点和凭据。从端点读取模型，或手动输入模型 ID。
4. 点击「调整默认模型」选择模型和默认思考强度。检查预览，确认后再写入。已启动 OpenCode 时，可以在「运行状态」验证服务是否加载了配置。

OP Switch 可以离线编辑本地配置。运行状态、可用模型和 MCP 连接状态需要本机 OpenCode V2 服务；查询时需能在 `PATH` 中找到 [OpenCode CLI](https://opencode.ai/docs/)。安装和卸载按当前 Windows 用户执行，可与 CC Switch 并存。

## 主要功能

| 功能         | 用途                                                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 供应商与模型 | 搜索端点模型，自动填充上下文和输出上限，自定义思考档位、默认强度及支持的 Fast 设置。内置 50 个模型的离线目录。             |
| MCP 与技能   | 添加远程 HTTP 或本地命令服务；从列表启停 MCP。导入技能目录，停用后仍可恢复技能和附件。                                     |
| 代理与扩展   | 编辑代理、命令和 Markdown 定义，管理插件、权限、策略及引用。                                                               |
| 配置与备份   | 分开管理全局和项目配置。结构化编辑保留未修改的 JSONC 注释和字段；保存前预览，改错后可从备份恢复。支持逐项预览旧条目转 V2。 |
| 外观         | OP Switch 支持浅色、深色和跟随系统；OpenCode 的 CLI/TUI 和桌面主题分别管理。                                               |

<details>
<summary>更多界面截图</summary>

**模型编辑 · 深色模式**

![模型编辑弹窗：令牌上限、默认思考强度、档位多选和 Fast 模式](docs/screenshots/model-editor-dark.png)

**MCP 服务管理**

![MCP 页面：查找、筛选并启停本地或远程服务](docs/screenshots/mcp.png)

</details>

## 常见问题

**为什么改了默认模型，当前会话还在用旧模型？** 默认模型主要用于新会话。已有会话可在 OpenCode 的模型选择器中单独切换。

**为什么关闭窗口后安装器还提示应用正在运行？** 关闭窗口会将 OP Switch 收到系统托盘。升级或卸载前，请从托盘菜单选择「退出」。

**哪里能查看原始配置文件？** 打开「设置 → 配置文件与优先级」。只想恢复一次修改时，用「备份」即可。

## 源码与许可

作者：[ming](https://github.com/byJming) · 联系邮箱：`woqiang@0610@163.com`

项目基于 [CC Switch v4.0.46](https://github.com/farion1231/cc-switch/tree/v4.0.46)，复用了设计组件、编辑器和 JSONC 编辑能力。CLI 主题模板来自 [OpenCode v2.4.2](https://github.com/anomalyco/opencode/tree/v2.4.2)，模型目录数据参考 [models.dev](https://models.dev/)。OP Switch 以 [MIT 许可](LICENSE)发布，保留上游版权声明。
