# OpenBitFun 小应用开发经验（SpecFlow 桥实践）

本文记录在 OpenBitFun 1.0.13（当前安装态）与 2.0（源码 HEAD）上开发/调试“SpecFlow 桥”小应用得到的可复用经验。代码是唯一事实；宿主版本升级后请以对应版本的宿主源码与实测为准。

参考源码：
- 仓库：https://github.com/openBitFun/OpenBitFun
- 1.0.13 关键文件：`src/apps/desktop/src/api/miniapp_agent_api.rs`、`src/crates/contracts/product-domains/src/miniapp/agent_bridge.rs`、`miniapp/compiler.rs`、`miniapp/bridge_builder.rs`、`src/apps/desktop/src/miniapp_desktop/{sdk.rs,chat.rs,mod.rs}`、`src/apps/miniapp-shell/src/{shell.rs,shell.html}`、`src/web-ui/src/app/scenes/miniapps/hooks/useMiniAppBridge.ts`
- 2.0 关键文件：`src/nsh-ui/src/miniAppChatBridge.ts`、`src/nsh-ui/src/spaceFrame.ts`、`src/nsh-ui/src/miniAppWindows.tsx`、`src/crates/contracts/product-domains/src/miniapp/bridge_builder.rs`
- 已安装参考小应用：`%APPDATA%/openbitfun/data/miniapps/f4fec59f-...`（循天问命），以及内置 `builtin-ppt-live`。

## 1. 小应用的组成与加载

一个已安装小应用就是 `%APPDATA%/openbitfun/data/miniapps/<app_id>/` 目录：

```
meta.json          应用元数据、权限、runtime_profile、i18n
package.json       npm 依赖（node.enabled=false 时可为空）
compiled.html      宿主加载前置文件（可先放占位 HTML）
source/index.html  界面结构
source/style.css   样式
source/ui.js       前端逻辑（ES 模块）
source/worker.js   Node Worker（不需要时保持空 module.exports = {}）
storage.json       宿主管理的 KV 存储（{key: value}）
```

- **目录名就是 app_id**；直接安装时 `meta.json` 的 `id` 必须与目录名一致。
- **加载顺序（1.0.13）**：`get_miniapp` 先 `MiniAppStorage::load`（会读取 `compiled.html`，缺失直接报 `Compiled HTML not found: <id>`），成功后才用 `source/` 调用 `compile_source` 生成真正的 `compiled_html` 覆盖。因此：
  - **必须保证 `compiled.html` 存在且非空**，哪怕只是占位 HTML；不能靠“删除后让宿主重新编译”。
  - 更新时保留 `storage.json`，只替换 `source/`、`meta.json`、`package.json`、`compiled.html`、同步标记文件；版本号 +1、更新 `updated_at`、保留 `created_at`。
  - 宿主打开应用（标签或独立窗口）时都会经 `get_miniapp` 重新编译，所以改 `source/` 后**关闭再重新打开**小应用即可生效，不需要手动删除导入。
- **标签页 vs 独立窗口**：
  - 标签页：Web UI 的 `useMiniAppBridge` 处理 `window.parent.postMessage` 的 JSON-RPC；工作区路径取自当前工作区（通常无 `\\?\` 前缀）。
  - 独立窗口：`openbitfun-miniapp-shell.exe --miniapp-launch <launch.json>`，通过私有 IPC 连接主进程；窗口壳把 `app.*` RPC 转发给主进程 `sdk.rs`，**会强制注入 `workspacePath = instance.workspace_path`**，而该值来自 `std::fs::canonicalize`，Windows 下带 `\\?\` 前缀。
  - 两种呈现都支持 `app.chat.claimComposer / focusSession`（1.0.13 窗口壳内置悬浮聊天面板；2.0 也支持）。

## 2. 权限与运行模式

`meta.json` 示例（SpecFlow 桥）：

```json
{
  "permissions": {
    "shell": {"allow": ["curl"]},
    "net": {"allow": ["127.0.0.1", "localhost"]},
    "node": {"enabled": false},
    "host": {"chat_composer": true},
    "agent": {"enabled": true, "rate_limit_per_minute": 30}
  },
  "runtime_profile": "compatibility"
}
```

经验：
- `node.enabled: false` 时不需要 Bun/Node Worker；`fs.* / shell.* / net.* / os.* / storage.*` 由宿主原语直接处理，`app.call(...)` 不可用。
- `runtime_profile: "compatibility"` 保留完整 Agent 工具能力（Shell/文件读写等），适合需要执行任务的小应用；`market_strict` 面向市场应用，会限制工具（如仅 WebSearch/WebFetch 与上下文快照 Read/Grep），不适合要跑命令/改文件的工具。
- 市场严格模式（`market_strict`）还会要求 `host.chat_composer: true` 才能使用 `app.chat.*`；兼容模式默认允许，但建议都声明。
- `app.net.fetch` 会拦截回环/内网地址（宿主 SSRF 过滤，报 `Network target resolves to a private or local address`）；访问本机服务请用 `app.shell.exec(['curl', ...])`，并给 `shell.allow` 加 `"curl"`（Windows 10 1803+ 自带 curl）。可先尝试 `net.fetch` 探测，失败自动回退 curl。
- `app.storage.get/set` 无额外权限，数据在 `storage.json`；写入失败要处理并重试（见第 5 节）。

## 3. Agent 会话 API 与“新建并启动会话”

### 3.1 1.0.13 可用 API

- `app.agent`：`ensureSession(opts)`、`createSession(opts)`（= ensureSession 且清空 sessionId）、`run(prompt, opts)`、`cancel(sessionId, turnId)`、`turnText(sessionId, turnId)`、`cancelStaleRuns()`、`onEvent(fn)`、`offEvent(fn)`、`expose({observe,act,actions})`。
- `app.chat`（1.0.13 没有 `open/sendMessage`）：`claimComposer(opts)`、`releaseComposer()`、`clearSession()`、`focusSession(sessionId)`、`setComposerDraft(text)`、`onUserMessage(fn)`、`offUserMessage(fn)`。
- 2.0 额外有：`app.chat.open({draft?})`、`toggle`、`close`、`sendMessage({text, displayText, ...})`、`getHostMode()`、`onHostModeChange`。

### 3.2 1.0.13 关键实测结论

| 调用方式 | 结果 |
| --- | --- |
| `ensureSession({sessionName, appDataWorkspace:'assistant'})` → `run(prompt,{sessionId, appDataWorkspace:'assistant'})` | `run` 报 `MiniApp agent session workspace does not match this run` |
| `run(prompt,{sessionName, displayText, appDataWorkspace:'assistant'})`（**不传 sessionId / workspacePath**） | **成功**：宿主直接新建隐藏会话并立即开始执行，会话工作区为 `<appdata>/assistant` |
| 再调用 `run(prompt,{sessionId, sessionName, displayText, appDataWorkspace:'assistant'})` | **成功**：复用同一会话 |
| `run(prompt,{sessionName, displayText})`（不传 appDataWorkspace） | 成功，会话工作区为宿主注入的 `workspacePath`；但独立窗口下为 `\\?\D:\...`，后续带 `sessionId` 复用会因路径规范化差异报 workspace 不匹配 |
| `ensureSession` 创建后 `focusSession(sessionId)` | 成功（但会话无法用 run 启动，见第一行） |

由此得到 1.0.13 的推荐主路径（**0.8.0 起已改为不传 `appDataWorkspace`，见 3.2.1：会话落在宿主注入的当前工作区、在会话历史中可见**；下面保留原实测记录供对照）：

```js
// 1) 领取悬浮助手气泡（幂等，focusSession 依赖它）
await app.chat.claimComposer({
  title: 'SpecFlow 任务会话',
  composer: { placeholder: '向当前任务会话补充指令…' },
  welcome: { title: 'SpecFlow 任务会话', description: '…', suggestions: [] },
});

// 2) 直接新建并启动一个会话（不传 sessionId，不传 workspacePath）
const r = await app.agent.run(prompt, {
  sessionName: '任务名',
  displayText: '用户可读的摘要',       // 气泡里展示的文案，prompt 可以是内部协议
  appDataWorkspace: 'assistant',      // 必须是单段相对路径；创建与后续复用保持一致
});

// 3) 在悬浮助手气泡中打开该会话
await app.chat.focusSession(r.sessionId);
```

要点：
- `appDataWorkspace` 用**单段相对路径**（如 `assistant` / `consult`）；带 `/` 的 `tasks/<id>` 在会话落盘规范化后容易与 `run` 期望值不一致。不要用 `workspacePath`（独立窗口会注入 `\\?\` 前缀）。
- 复用会话时 `sessionId` 与 `appDataWorkspace` 必须与创建时一致。
- `focusSession` 要求：小应用当前持有 `claimComposer`，且该 `sessionId` 是本小应用通过 `agent.run` / `ensureSession` 启动过的（前端/宿主按实例记录）。
- `run` 的返回：`{sessionId, turnId, actionRunId, status}`。
- 小应用重开/实例重建后，内存中的已启动会话集合为空，点旧任务“打开会话”可先用 `app.agent.ensureSession({sessionId, sessionName, appDataWorkspace})` 恢复绑定，再 `focusSession`。
- 用户从气泡输入补充指令经 `app.chat.onUserMessage(payload)` 回到小应用；1.0.13 用 `agent.run(text, {sessionId, sessionName, displayText, appDataWorkspace, imageContexts?})` 复用会话。若仍报 workspace 不匹配（独立窗口 `\\?\` 规范化差异），降级为不传 `sessionId` 新建会话并更新记录。
- 回合事件：`app.agent.onEvent(ev)` 中 `ev.sourceEvent` 为 `dialog-turn-completed` / `dialog-turn-failed` / `dialog-turn-cancelled`（1.0.13 窗口壳也转发 `dialog-turn-interrupted` 等）；用 `sessionId` + `turnId` 匹配任务并回报。
- `displayText` 与 `prompt` 分离：`prompt` 可以带内部协议/长上下文，`displayText` 给用户看，避免气泡里出现内部提示词。
- 1.0.13 会话是隐藏子会话（`sessionKind: subagent`，`createdBy: miniapp-agent:<appId>:<runId>`），不在主会话列表；2.0 的普通会话桥接则使用助手工作区普通会话。

### 3.2.1 会话历史可见性（0.8.0 起）

- 1.0.13 传 `appDataWorkspace`（如 `'assistant'`）会把会话放到小应用数据目录下的私有工作区，属于小应用自有/隐藏会话，**OpenBitFun 会话历史中看不到**。
- 0.8.0 起 1.0.13 主路径改为 `app.agent.run(prompt, {sessionName, displayText})`，**不传 `appDataWorkspace`、不传 `workspacePath`、不传 `sessionId`**：宿主把当前工作区（主窗口标签为当前工作区；独立窗口为启动记录里的 `workspacePath`）作为会话工作区，会话成为普通助手会话，可在会话历史中继续对话。`ensureSession` 恢复绑定、气泡补充指令复用同样不带 `appDataWorkspace`。
- 独立窗口的 `workspacePath` 可能带 `\\?\` 前缀，复用带 `sessionId` 的回合仍可能报 `workspace does not match`，此时降级为新建会话并更新记录（与旧版相同）。
- 2.0 走 `app.chat.open + app.chat.sendMessage`，本来就是普通助手会话。
- 该结论按 1.0.13 源码中 `miniapp_agent_api.rs` 对 `appDataWorkspace` 缺省时取当前工作区的逻辑推断，本机 1.0.13 未做窗口实测；若宿主行为有出入，以“会话列表是否出现”为准再决定是否改回 `appDataWorkspace`。

### 3.3 2.0 普通会话桥接

检测方式：

```js
const isV2Chat = () =>
  typeof app.chat?.open === 'function' &&
  typeof app.chat?.sendMessage === 'function';
```

2.0 路径：

```js
await app.chat.claimComposer({ /* 同上 */ });
try { await app.chat.open({}); } catch {}
const r = await app.chat.sendMessage({ text: prompt, displayText });
// r = { sessionId, turnId, outcome }
```

- `app.chat.open` / `sendMessage` 走**普通会话**（默认助手工作区；无会话时自动新建），不是隐藏子会话；`sendMessage` 会自动打开紧凑悬浮会话（或侧栏模式下聚焦相邻普通会话）。
- `app.chat.sendMessage` 会跟踪该回合并把 `agent:event` 转发给小应用（`sourceEvent` 同上），可用于回报。
- `app.chat.onUserMessage` 在 2.0 中收到用户从普通会话输入框提交的消息（当小应用持有 claim 且会话表面处于激活状态）；小应用应调用 `app.chat.sendMessage({text, displayText})` 回送内部 prompt，避免递归拦截（宿主对自身发送带 `bypassMiniAppHook`）。
- 2.0 的 `chat.focusSession` 只是确保普通会话；`clearSession` 为空操作。
- 兼容策略：优先判断 `isV2Chat()`；否则走 1.0.13 的 `agent.run` 路径。两种分支共用同一个 `startSession()` 封装。

## 4. 小应用安装/更新与自动同步

SpecFlow 的自动安装实现见 `core/install.mjs`：
- 宿主目录 `hostDir()`：`SPECFLOW_HOST_DIR` 环境变量（绝对路径）> `%APPDATA%/openbitfun`（存在）> `%APPDATA%/genmate`（内网换皮名，存在）> 默认 `%APPDATA%/openbitfun`。用户级 skill 目录 `<宿主目录>/skills`，小应用目录 `<宿主目录>/data/miniapps/specflow-bridge/`。`install-sf.mjs --global` 用同一探测规则。宿主未检测到时 `installMiniappToHost` 返回 `skipped` 并在原因中带上探测路径。
- 目标目录 `<宿主目录>/data/miniapps/specflow-bridge/`，直接写入而非通过 UI 导入。
- 内容哈希（`meta.json` 除生命周期字段外的部分、`package.json`、`source/*`，含预置地址/令牌）记录在 `.specflow-sync.json`，未变则跳过。
- 变化时只替换 `source/`、`package.json`、`meta.json`、`compiled.html`、`.specflow-sync.json`，保留 `storage.json` 等数据；先写同盘临时目录再替换，失败回滚。
- 更新时**写入 `compiled.html` 占位 HTML**（不能删除）。首次安装也写入。
- 服务启动时同步一次；源码态监听 `openbitfun-app/`（0.5 秒防抖）自动更新。`SPECFLOW_PORT` 环境变量存在时默认不自动同步（测试实例防污染宿主）；`SPECFLOW_OPENBITFUN_AUTOSYNC=1/0` 强制开/关。
- 更新后已打开的小应用需要关闭再重新打开才会加载新版本；首次安装若 OpenBitFun 正在运行且列表未出现，重启 OpenBitFun。
- 手动导入包（`buildMiniapp`）也应包含 `compiled.html` 占位文件；单文件 `specflow-bridge.miniapp.json` 供 OpenBitFun Agent 创建小应用使用（含 `html/css/uiJs/workerJs/permissions`）。
- 如果以前手动导入过随机 ID 副本，自动安装不会删除它们，只在结果中列出。

## 5. 常见坑与排查方法

| 现象 | 根因 | 解决/排查 |
| --- | --- | --- |
| 打开小应用报 `Compiled HTML not found: <id>` | 安装/更新时删除了 `compiled.html`，或首次安装未写 | 安装/更新时写入非空占位 `compiled.html`；确认目标目录存在该文件 |
| `app.agent.run` 报 `MiniApp agent session workspace does not match this run` | ① 早期版本 `ensureSession` 创建后 `run(sessionId)` 校验不通过；② 独立窗口 `workspacePath` 注入 `\\?\` 前缀，与规范化后的会话工作区不一致；③ 带 `sessionId` 复用时工作区与创建时不同 | 0.8.0 起用 `run(prompt,{sessionName,displayText})`（不传 sessionId/workspacePath/appDataWorkspace）直接新建并启动；复用必须与创建时工作区一致；独立窗口复用失败时降级新建会话 |
| `focusSession` 报 `this MiniApp does not hold the bubble composer` / `unknown session` | 未 `claimComposer`，或会话不是本小应用通过 `agent.run/ensureSession` 启动的 | 先 `claimComposer`（幂等）；重开小应用后先 `ensureSession` 恢复绑定再 `focusSession` |
| `app.net.fetch` 报 `Network target resolves to a private or local address` | 宿主 SSRF 过滤禁止回环/内网 | 用 `app.shell.exec(['curl', ...])` 访问本机服务，权限 `shell.allow: ["curl"]` |
| `app.chat.open/sendMessage is not a function` | 宿主是 1.0.13（只有 claimComposer/focusSession 等） | 用 `typeof app.chat.open === 'function'` 检测，回退到 1.0.13 `agent.run` 路径 |
| 独立窗口聊天面板看不到执行过程 | 未 `focusSession`，或未 `claimComposer`，或窗口壳版本旧 | 确认调用顺序 claim → run → focus；确认宿主版本与 `miniapp_chat_snapshot_v1` 能力 |
| `storage.json` 偶发未写入最新状态 | 1.0.13 窗口壳存储写入偶发未落盘（首次写失败/竞争） | 保存函数 `.catch` 后 400ms 重试一次；不要把关键状态只放在内存 |
| 更新后小应用仍是旧界面 | 已打开实例未重开；或只替换了部分文件 | 关闭并重新打开小应用；确认 `source/`、`meta.json`、`compiled.html` 都已替换且 `version` 递增 |
| 小应用列表不出现/需要重启 OpenBitFun | 宿主启动时读取小应用列表 | 重启 OpenBitFun；直接写入 `miniapps/<id>/` 目录后重新打开列表 |
| 内网安装后宿主目录找不到（换皮 genmate） | 代码/文档写死 `%APPDATA%/openbitfun` | 0.8.0 起走 `hostDir()` 探测；非默认位置设 `SPECFLOW_HOST_DIR` |

### 调试手段（实测有效）

1. **独立窗口直接启动小应用**：复制一份启动记录（`%APPDATA%/openbitfun/data/miniapp-desktop/launchers/<uuid>/launch.json`，`appId` 指向目标小应用，`workspacePath` 用 `\\?\D:\...`），执行：
   ```
   C:\Users\Administrator\AppData\Local\OpenBitFun\openbitfun-miniapp-shell.exe --miniapp-launch <launch.json 绝对路径>
   ```
   可绕过主窗口 UI，直接验证小应用加载、桥接 RPC、Agent 会话与窗口内聊天面板。
2. **探针小应用**：临时创建 `data/miniapps/<probe-id>/`，在 `ui.js` 里把 `Object.keys(app)`、`Object.keys(app.agent)`、`Object.keys(app.chat)`、`ensureSession/run/focus` 的返回与错误写入 `app.storage.set('probe', out)`，随后读取该应用目录的 `storage.json`。这是定位 API 行为与版本差异最快的方法。
3. **日志**：
   - `%APPDATA%/openbitfun/logs/<会话目录>/webview.log`：Agent 回合开始/完成、会话 ID、项目工作区路径、Tauri 命令错误（如 `miniapp_agent_run` 失败原因）。
   - `app.log`：宿主侧 MiniApp 生命周期、错误。
   - 小应用自身 `storage.json` 与 `data/miniapps/<id>/` 下的工作区目录。
4. **截图**：PowerShell `System.Drawing` 截屏可确认窗口内 UI 状态与气泡内容，避免只看落盘状态误判（落盘可能滞后）。
5. **源码对照**：安装态是 OpenBitFun 1.0.13（Tauri + `web-ui`）；仓库 HEAD 是 2.0（NSH + Rust）；遇到 API 行为差异先确认宿主版本，再对照对应 tag（`git fetch --depth 1 origin tag v1.0.13`）。

## 6. 新小应用开发检查清单

- [ ] `meta.json`：`id` 与目录名一致；权限最小集；需要 Agent 时 `agent.enabled=true`；需要气泡时加 `host.chat_composer=true`；需要执行任务保持 `runtime_profile: "compatibility"`。
- [ ] 目录内始终有非空 `compiled.html` 占位文件；更新流程不删除它。
- [ ] `node.enabled=false` 且不需要 Worker 时 `worker.js` 留空；需要本机 HTTP 时用 `shell.exec` + curl。
- [ ] 1.0.13 会话创建用 `agent.run(prompt, {sessionName, displayText})`（不传 sessionId/workspacePath/appDataWorkspace，会话为普通会话、历史可见）；2.0 用 `isV2Chat()` 检测并走 `chat.open` + `chat.sendMessage`；保留 1.0.13 回退。
- [ ] 宿主目录兼容换皮名：skill/小应用安装走 `hostDir()` 探测（`SPECFLOW_HOST_DIR` > openbitfun > genmate），不要写死 `%APPDATA%/openbitfun`。
- [ ] 小应用形态：一个“桥”小应用 + 主会话领取即可，不做两版小应用，也不把桌面端工作台整体塞进小应用（无本地端口、`net.fetch` 拦截回环、窗口尺寸受限；桌面端用独立窗口打开 `http://127.0.0.1:42731/`）。
- [ ] `claimComposer` 幂等调用，`focusSession` 在 run 之后调用；错误显式显示。
- [ ] 处理 `dialog-turn-completed/failed/cancelled/interrupted`；按 `sessionId` + `turnId` 匹配并上报；手动会话不要上报到外部队列。
- [ ] 存储写入失败有重试；更新后提示用户关闭再打开小应用。
- [ ] 在真实 OpenBitFun 独立窗口与主窗口标签各测一次；2.0 行为若无法实测，在文档中明确标注“按源码实现，未实测”。

## 7. 版本差异速查

| 能力 | 1.0.13（安装态） | 2.0（源码 HEAD） |
| --- | --- | --- |
| 呈现 | Tauri 主窗口标签 + 独立 `miniapp-shell` 窗口 | NSH 主窗口/独立窗口（`miniAppWindows`） |
| 小应用会话 | `app.agent.*` 普通会话（不传 appDataWorkspace，历史可见） | `app.chat.*` 普通会话为主；仍保留 `agent.*` |
| 气泡 | `claimComposer` + `focusSession` + `setComposerDraft` | `claimComposer` + `focusSession`（确保普通会话）+ `open/toggle/close` |
| 发消息 | `app.agent.run` | `app.chat.sendMessage({text, displayText})` |
| 消息拦截 | `chat.onUserMessage`（气泡输入） | `chat.onUserMessage`（普通会话输入拦截，需用 `sendMessage` 回送） |
| `chat.clearSession` | 清除气泡会话绑定 | 空操作 |
| `focusSession` | 需要 claim + 本应用启动过的会话 | 确保普通会话，无隐藏会话绑定 |
