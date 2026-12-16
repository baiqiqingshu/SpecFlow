# SpecFlow 桥（OpenBitFun 小应用）

把 SpecFlow 桌面端的“在 OpenBitFun 执行”任务送进 OpenBitFun：小应用领取任务 → 创建 Agent 会话并开始执行 → 向 SpecFlow 回报状态。你在 OpenBitFun 里能看到 Agent 的执行过程，并可随时输入补充指令介入。

## 安装

推荐：在 SpecFlow 桌面端打开「OpenBitFun 集成」页，点“生成导入包并打开文件夹”。生成的包已预置本机地址和令牌。

然后在 OpenBitFun：首页 → 小应用 → **导入小应用** → 选择生成的文件夹（含 `meta.json`、`source/`、`package.json`）。OpenBitFun 目前只支持“选择文件夹”导入，没有拖拽、协议链接或命令行导入。

手动安装：直接导入本目录（`openbitfun-app/`，发布包中为 `openbitfun/`），打开应用后在“连接设置”填写：

- SpecFlow 地址：默认 `http://127.0.0.1:42731`（必须是 `127.0.0.1`，不能用 localhost）
- 令牌：SpecFlow「OpenBitFun 集成」页“复制令牌”

备选（单文件）：`specflow-bridge.miniapp.json` 含名称、权限、html/css/uiJs/workerJs，可让 OpenBitFun 的 Agent 用其“创建小应用”能力按此内容创建（未实测）。

重复导入会产生新的副本（OpenBitFun 导入时分配新 ID），请先删除旧的“SpecFlow 桥”。

## 使用

1. 先启动 SpecFlow，再在 OpenBitFun 打开“SpecFlow 桥”并**保持打开**（可切到后台标签）。顶部显示“已连接”。
2. SpecFlow 点击“在 OpenBitFun 执行”，任务出现在列表，自动创建会话 `[SpecFlow] 编号 工作流`。
3. 点任务的“打开会话”：右下角会话气泡显示该会话的执行过程；在气泡输入框输入即为向同一会话追加指令（人工介入）。
4. 顶部按钮：重新拉取、暂停/恢复接收、连接设置。

## 会话模式

- **项目会话**（默认）：任务带工作目录（项目代码仓路径）时，用 `app.agent.run({workspacePath})` 创建会话，Agent 工作区即项目目录。若宿主拒绝（目录未被 OpenBitFun 识别等），自动降级为助理会话并在任务说明中提示。
- **助理会话**：`createSession({appDataWorkspace})`，工作区是小应用数据目录 `tasks/<任务ID>`；提示词前缀写明项目目录，要求 Agent 用绝对路径读写项目文件。

限制：项目会话是否可用取决于 OpenBitFun 版本，需人工验证；项目会话在重启 OpenBitFun 后无法重新绑定（`ensureSession` 仅支持小应用数据目录工作区）。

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
