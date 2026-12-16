# SpecFlow 桥（OpenBitFun 小应用）

> **本小应用只是可选的“后台会话”方式。** SpecFlow 默认的“执行”走**主会话领取**：任务入待领取队列，用户在任意 OpenBitFun 主会话（小舟或项目会话）说“领取 SpecFlow 任务”，该会话的 Agent 经 sf-desktop 技能运行 `node cli.mjs tasks claim` 领取并在当前会话执行。只有在 SpecFlow“执行”弹框里选择“改用小应用后台会话”的任务（`target=miniapp`）才会被本应用领取。
>
> **已知限制**：项目会话创建时报 `MiniApp agent session workspace does not match this run`——宿主 `app.agent.run` 带 `workspacePath` 但无 `sessionId` 的路径不可用，小应用已不再使用，自动降级为助理会话（`ensureSession` + `appDataWorkspace`）；若降级仍失败（失败消息会同时列出两条创建路径的错误），请改用主会话领取。新的创建路径尚未在真实 OpenBitFun 中实测。

把 SpecFlow 桌面端改派给小应用的任务送进 OpenBitFun：小应用领取任务 → 创建 Agent 会话并开始执行 → 向 SpecFlow 回报状态。你在 OpenBitFun 里能看到 Agent 的执行过程，并可随时输入补充指令介入。

## 安装

### 自动安装/更新（默认）

SpecFlow 直接把本应用写入 OpenBitFun 的小应用目录 `%APPDATA%/openbitfun/data/miniapps/specflow-bridge/`（目录名即应用 ID，与 `meta.json` 的 `id` 一致），已预置本机地址和令牌，无需手动导入：

- **SpecFlow 启动时**自动执行一次；源码态运行时还会监听 `openbitfun-app/`，文件变更 0.5 秒后自动更新。
- 「OpenBitFun 集成」页 → “安装/更新到 OpenBitFun”；或命令行 `npm run sync:openbitfun`（`node scripts/sync-openbitfun.mjs`，加 `--check` 只报告不写入）。
- 内容（`meta.json` 除生命周期字段外的部分、`package.json`、`source/*`，含预置地址与令牌）的 sha256 记在目录内 `.specflow-sync.json`；未变化则跳过（unchanged）。
- 变化时只替换 `source/`、`package.json`、`meta.json`：`version` +1、`updated_at` 更新、`created_at` 保留，`runtime.ui_recompile_required=true`，并删除 `compiled.html`，OpenBitFun 打开应用时按 `source/` 重新编译。`storage.json`、`tasks/` 等应用数据原样保留。先写临时目录再替换，失败会回滚。
- 已在 OpenBitFun 中打开的“SpecFlow 桥”需关闭后重新打开才会加载新版本；首次安装时若 OpenBitFun 正在运行而列表里没有出现，重启 OpenBitFun。
- 未安装 OpenBitFun（`%APPDATA%/openbitfun/data` 不存在）时跳过。关闭自动安装：`config.json` 设 `"openbitfun": {"autoSync": false}`（`enabled: false` 也会关闭）。只要设置了 `SPECFLOW_PORT` 环境变量启动（不论端口是否与配置相同，视为测试/并行实例）就不自动同步，避免把临时令牌写进宿主（环境变量 `SPECFLOW_OPENBITFUN_AUTOSYNC=1` 强制同步，`=0` 强制关闭）。`SpecFlow.exe` 启动器不设置 `SPECFLOW_PORT`，正常使用不受影响。
- 以前手动导入的副本（随机 ID 目录、名称含 SpecFlow）不会被删除，只在结果中列出；确认新版可用后可在 OpenBitFun 小应用列表中删除。

### 手动导入（备选）

在 SpecFlow 桌面端打开「OpenBitFun 集成」页，点“备选：生成导入包并打开文件夹”。生成的包已预置本机地址和令牌。

然后在 OpenBitFun：首页 → 小应用 → **导入小应用** → 选择生成的文件夹（含 `meta.json`、`source/`、`package.json`）。OpenBitFun 只支持“选择文件夹”导入，没有拖拽、协议链接或命令行导入。

手动安装：直接导入本目录（`openbitfun-app/`，发布包中为 `openbitfun/`），打开应用后在“连接设置”填写：

- SpecFlow 地址：默认 `http://127.0.0.1:42731`（必须是 `127.0.0.1`，不能用 localhost）
- 令牌：SpecFlow「OpenBitFun 集成」页“复制令牌”

备选（单文件）：`specflow-bridge.miniapp.json` 含名称、权限、html/css/uiJs/workerJs，可让 OpenBitFun 的 Agent 用其“创建小应用”能力按此内容创建（未实测）。

手动重复导入会产生新的副本（OpenBitFun 导入时分配新 ID），请先删除旧的“SpecFlow 桥”；自动安装固定使用 `specflow-bridge` 目录，不会产生副本。

## 使用

1. 先启动 SpecFlow，再在 OpenBitFun 打开“SpecFlow 桥”并**保持打开**（可切到后台标签）。顶部显示“已连接”。
2. SpecFlow 点击“执行”，在弹框中选“改用小应用后台会话”，任务出现在列表，自动创建会话 `[SpecFlow] 编号 工作流`。
3. 点任务的“打开会话”：右下角会话气泡显示该会话的执行过程；在气泡输入框输入即为向同一会话追加指令（人工介入）。
4. 顶部按钮：重新拉取、暂停/恢复接收、连接设置。

## 会话模式

- 固定为**助理会话**：先 `app.agent.ensureSession({sessionName, appDataWorkspace:'tasks/<任务ID>'})`（不传 sessionId，新建），再 `app.agent.run(prompt, {sessionId, appDataWorkspace})`，两处 `appDataWorkspace` 保持一致（相对路径，对应小应用数据目录）。提示词前缀写明项目目录，要求 Agent 用绝对路径读写项目文件。
- 若上述路径失败，改用 `createSession` 再 `run`；两条路径都失败时，任务失败消息会同时包含两条路径的错误，便于排查。
- **不再使用项目会话**（`run({workspacePath})`）：宿主该路径已知不可用，会报 `MiniApp agent session workspace does not match this run`。想让任务在项目工作区/主会话中执行，请使用 SpecFlow 的“主会话领取”。

以上创建路径依据宿主 miniapp-dev 文档与内置示例（PPT Live）编写，**尚未在真实 OpenBitFun 中实测**。

## 实现要点与限制（源码调研结论）

- 小应用不能监听端口，且 `app.net.fetch` 会拦截回环/内网地址（宿主 SSRF 过滤），所以默认通过 `app.shell.exec(['curl', …])` 长轮询 `GET /bridge/poll`；若宿主版本放开了 `net.fetch`，启动检测通过后自动改用它。需要 Windows 自带 `curl.exe`（Win10 1803+）。
- 权限：`shell.allow=["curl"]`、`net.allow=["127.0.0.1","localhost"]`、`agent.enabled=true`，无文件系统权限，不启用 Node Worker。
- Agent 会话是**小应用自有会话**，在 OpenBitFun 主会话列表中不可见；只能从本小应用“打开会话”（`app.chat.focusSession`）。
- 回报接口使用 ASCII 的 GET 查询串，避免 Windows 命令行传中文被编码破坏；令牌通过 `X-SpecFlow-Token` 头传递。
- 小应用关闭/OpenBitFun 退出后不再领取；已领取但未建会话的任务 90 秒后回到队列。

## 目录

```
meta.json  package.json
source/index.html style.css ui.js worker.js esm_dependencies.json
specflow-bridge.miniapp.json   单文件形式（由 SpecFlow 生成/同步）
```

`source/ui.js` 中 `/*SF_PRESET*/…/*END*/` 是安装时写入地址与令牌的位置，手动导入时保持为空即可。
