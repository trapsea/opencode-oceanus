# 外部代码检索工具迁移

Oceanus 不再下载、注册或管理 codebase-memory-mcp，也不再提供 `cbm_*` 包装工具、专属 hook 或守护进程管理。旧 `codebaseMemory`、`tools.cbm_*` 和 `hooks.cbm_guidance` 配置为兼容保留，但不产生效果，可手动删除。插件不会清理旧缓存、索引或宿主 MCP 配置，也不会停止已有进程。

请根据所用工具的官方文档，在宿主中自行安装及配置 MCP 或配套技能。`code-intelligence` 根据当前会话能力选择工具，多个候选时询问用户，并在 Intake 和 Review 前按工具实际能力初始化或更新索引；不可用时回退源码检索。工具权限、索引副作用及远程数据访问由用户、宿主和服务端控制；原 CBM 专属写保护已移除，请自行配置权限。

自动更新使用独立缓存 `opencode-oceanus/update`；旧 CBM 缓存中的更新状态不自动迁移，也不会删除，升级后可能重新检查一次版本。
