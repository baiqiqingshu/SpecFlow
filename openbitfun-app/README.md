# SpecFlow 桥（OpenBitFun 小应用）

> **本小应用只是可选的“后台会话”方式。** SpecFlow 默认的“执行”走**主会话领取**：任务入待领取队列，用户在任意 OpenBitFun 主会话（小舟或项目会话）说“领取 SpecFlow 任务”，该会话的 Agent 经 sf-desktop 技能运行 `node cli.mjs tasks claim` 领取并在当前会话执行。只有在 SpecFlow“执行”弹框里选择“改用小应用后台会话”的任务（`target=miniapp`）才会被本应用领取。

把 SpecFlow 桌面端改派给小应用的任务送进 OpenBitFun：小应用领取任务 → 直接启动一个助手 Agent 会话并立即开始执行 → 向 SpecFlow 回报状态。会话显示在右下角悬浮助手气泡中，可随时输入补充指令介入。

## 安装

### 自动安装/更新（默认）

SpecFlow 直接把本应用写入 `<宿主目录>/data/miniapps/specflow-bridge/`（目录名即应用 ID，与 `meta.json` 的 `id` 一致），已预置本机地址和令牌，无需手动导入。宿主目录依次为显式的 `SPECFLOW_HOST_DIR`、已存在的 `%APPDATA%/openbitfun`、已存在的 `%APPDATA%/genmate`，默认 openbitfun：

- **SpecFlow 启动时**自动执行一次；源码态运行时还会监听 `openbitfun-app/`，文件变更 0.5 秒后自动更新。
- 「OpenBitFun 集成」页 → “安装/更新到 OpenBitFun”；或 `node app/cli.mjs miniapp install`（源码 `node cli.mjs miniapp install`，先核对服务实例）。源码还可用 `npm run sync:openbitfun -- --check` 检查同步状态。
- 内容（`meta.json` 除生命周期字段外的部分、`package.json`、`source/*`，含预置地址与令牌）的 sha256 记在目录内 `.specflow-sync.json`；未变化则跳过（unchanged）。
- 变化时只替换 `source/`、`package.json`、`meta.json`、`compiled.html`：`version` +1、`updated_at` 更新、`created_at` 保留，`runtime.ui_recompile_required=true`。`compiled.html` 写入的是一个**占位 HTML**（不是删除）——宿主 `get_miniapp` 会先读它，缺失会直接报 `Compiled HTML not found`；宿主打开应用时仍按 `source/` 重新编译出真正的界面。`storage.json`、`tasks/` 等应用数据原样保留。先写临时目录再替换，失败会回滚。
- 已在 OpenBitFun 中打开的“SpecFlow 桥”需关闭后重新打开才会加载新版本；首次安装时若 OpenBitFun 正在运行而列表里没有出现，重启 OpenBitFun。
- 未检测到宿主（`<宿主目录>/data` 不存在）时跳过。关闭自动安装：`config.json` 设 `"openbitfun": {"autoSync": false}`（`enabled: false` 也会关闭）。只要设置了 `SPECFLOW_PORT` 环境变量启动（不论端口是否与配置相同，视为测试/并行实例）就不自动同步，避免把临时令牌写进宿主（环境变量 `SPECFLOW_OPENBITFUN_AUTOSYNC=1` 强制同步，`=0` 强制关闭）。`SpecFlow.exe` 启动器不设置 `SPECFLOW_PORT`，正常使用不受影响。
- 以前手动导入的副本（随机 ID 目录、名称含 SpecFlow）不会被删除，只在结果中列出；确认新版可用后可在 OpenBitFun 小应用列表中删除。

### 手动导入（备选）

在 SpecFlow 桌面端打开「OpenBitFun 集成」页，点“备选：生成导入包并打开文件夹”。生成的包已预置本机地址和令牌（同样含 `compiled.html` 占位文件）。

然后在 OpenBitFun：首页 → 小应用 → **导入小应用** → 选择生成的文件夹（含 `meta.json`、`source/`、`package.json`、`compiled.html`）。OpenBitFun 只支持“选择文件夹”导入，没有拖拽、协议链接或命令行导入。

手动安装：直接导入本目录（`openbitfun-app/`，发布包中为 `openbitfun/`；目录内含 `compiled.html` 占位文件，宿主打开时按 `source/` 重新编译），打开应用后在“连接设置”填写：

- SpecFlow 地址：默认 `http://127.0.0.1:42731`（必须是 `127.0.0.1`，不能用 localhost）
- 令牌：SpecFlow「OpenBitFun 集成」页“复制令牌”

备选（单文件）：`specflow-bridge.miniapp.json` 含名称、权限、html/css/uiJs/workerJs，可让 OpenBitFun 的 Agent 用其“创建小应用”能力按此内容创建（未实测）。

手动重复导入会产生新的副本（OpenBitFun 导入时分配新 ID），请先删除旧的“SpecFlow 桥”；自动安装固定使用 `specflow-bridge` 目录，不会产生副本。

## 使用

1. 先启动 SpecFlow，再在 OpenBitFun/GenMate 选择工作区，从「小应用 → 已安装 → SpecFlow 桥」打开并**保持打开**。顶部显示“已连接”。需要独立窗口时，在桥标签页点「在独立窗口打开」并确认；窗口壳仅可重放宿主为该应用和工作区生成的原始记录。秒退且无可聚焦窗口时，用宿主标签页，不反复启动窗口壳。Agent 可按 `sf-desktop` 的「启动流程」共同启动。
2. SpecFlow 点击“执行”，在弹框中选“改用小应用后台会话”，任务出现在列表，小应用直接启动一个助手会话（`[SpecFlow] 编号 工作流`）并立即开始执行。
3. 右下角悬浮助手气泡显示该会话的执行过程；在气泡输入框输入即为向同一会话追加指令（人工介入）。也可点任务的“打开会话”把该会话重新聚焦到气泡。
4. 顶部按钮：新建会话、重新拉取、暂停/恢复接收、连接设置。“新建会话”会手动启动一个助手会话（不向 SpecFlow 回报），用于验证或直接拉起助手 Agent。

## 会话模式

- 1.0.13 使用 `appDataWorkspace = 'assistant'`（单段相对路径，落在小应用数据目录下），创建与后续复用保持同一值；**不传 `workspacePath`**（独立窗口模式下宿主会注入 `\\?\` 前缀路径）。
- 气泡输入框：先 `app.chat.claimComposer({title, composer.placeholder, welcome})` 领取（幂等），`focusSession` 依赖它；领取失败会在界面显示错误，不静默吞掉。
- **OpenBitFun 2.0**（`app.chat.open` 与 `app.chat.sendMessage` 都存在）：`claimComposer` → `app.chat.open({})` → `app.chat.sendMessage({text, displayText})`，走**助手普通会话**（助手工作区，无会话时自动新建），返回 `{sessionId, turnId}`；该回合的 `agent:event` 会转发给小应用。
- **OpenBitFun 1.0.13**（没有 `chat.open/sendMessage`）：`claimComposer` → `app.agent.run(prompt, {sessionName, displayText, appDataWorkspace:'assistant'})`（**不传 sessionId，也不传 workspacePath**）直接新建并启动会话 → `app.chat.focusSession(sessionId)` 在气泡中打开。若该路径失败，回退 `app.agent.ensureSession({sessionName, appDataWorkspace})` + `app.agent.run(prompt, {sessionId, sessionName, displayText, appDataWorkspace})`；两条路径都失败时，失败消息会同时列出两条错误，便于排查。
- 气泡补充指令（`chat.onUserMessage`）：2.0 用 `app.chat.sendMessage({text, displayText})`；1.0.13 用 `app.agent.run(text, {sessionId, sessionName, displayText, appDataWorkspace, imageContexts?})` 复用同一会话。

## 已知限制

- 1.0.13 **独立窗口模式**下复用旧会话时，宿主可能因 `workspacePath` 规范化差异（`\\?\` 前缀）报 `MiniApp agent session workspace does not match this run`；此时气泡补充指令会自动降级为**新建会话**（不传 `sessionId`），并更新任务记录。
- 重开小应用后（进程内已启动会话集合为空）点“打开会话”：1.0.13 先尝试 `app.agent.ensureSession({sessionId, sessionName, appDataWorkspace})` 恢复绑定再 `focusSession`，失败会显式提示“无法打开会话”及原因。
- 1.0.13 的 `agent.run` 固定创建**小应用自有会话**；省略 `appDataWorkspace` 也不会显示在左侧会话历史，已用真实独立窗口的“新建会话”验证。2.0 走普通助手会话，本轮未实测 2.0。
- 想让任务在项目工作区/主会话中执行，请使用 SpecFlow 的“主会话领取”。

## 实现要点

- 小应用不能监听端口，且 `app.net.fetch` 会拦截回环/内网地址（宿主 SSRF 过滤），所以默认通过 `app.shell.exec(['curl', …])` 长轮询 `GET /bridge/poll`；若宿主版本放开了 `net.fetch`，启动检测通过后自动改用它。需要 Windows 自带 `curl.exe`（Win10 1803+）。
- 权限：`shell.allow=["curl"]`、`net.allow=["127.0.0.1","localhost"]`、`host.chat_composer=true`、`agent.enabled=true`，无文件系统权限，不启用 Node Worker；`runtime_profile` 保持 `compatibility`（需要 shell/文件工具执行任务）。
- 回报接口使用 ASCII 的 GET 查询串，避免 Windows 命令行传中文被编码破坏；令牌通过 `X-SpecFlow-Token` 头传递。
- 手动“新建会话”产生的记录标记 `local:true`，不会向 SpecFlow 回报。
- 小应用关闭/OpenBitFun 退出后不再领取；已领取但未建会话的任务 90 秒后回到队列。

## 目录

```
meta.json  package.json  compiled.html
source/index.html style.css ui.js worker.js esm_dependencies.json
specflow-bridge.miniapp.json   单文件形式（由 SpecFlow 生成/同步）
```

`compiled.html` 是占位 HTML（宿主打开时按 `source/` 重新编译）；安装/导入包目录还会包含 `README.md`。

`source/ui.js` 中 `/*SF_PRESET*/…/*END*/` 是安装时写入地址与令牌的位置，手动导入时保持为空即可。
