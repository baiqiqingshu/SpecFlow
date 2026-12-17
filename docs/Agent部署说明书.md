# SpecFlow 0.8.0 · 内网 Agent 部署说明书

本文面向内网环境中的自动化 Agent：按步骤执行即可完成 SpecFlow 的解压、启动、skill 安装、OpenBitFun（内网换皮名 **genmate**）小应用安装与联调验证。所有命令为 PowerShell。发布包根目录下称「解压目录」，示例用 `D:\SpecFlow`，请替换为实际路径。

## 1. 前置条件

- Windows 10/11 x64。
- **Node.js 20 或更高版本**、**Git** 在系统 PATH 中。发布包不内置 node 与 git。验证：

```powershell
node -v    # 需要 v20.x 或更高
git --version
```

- 内网 OpenBitFun 的换皮名为 **genmate**，宿主目录按以下顺序探测（安装 skill 与小应用时同一规则）：
  1. 环境变量 `SPECFLOW_HOST_DIR`（绝对路径，显式指定，优先级最高）；
  2. `%APPDATA%\openbitfun`（存在则优先，保持老机器行为）；
  3. `%APPDATA%\genmate`；
  4. 都不存在时默认 `%APPDATA%\openbitfun`。

  确认实际宿主目录：

```powershell
$host = if ($env:SPECFLOW_HOST_DIR) { $env:SPECFLOW_HOST_DIR } `
  elseif (Test-Path "$env:APPDATA\openbitfun") { "$env:APPDATA\openbitfun" } `
  elseif (Test-Path "$env:APPDATA\genmate") { "$env:APPDATA\genmate" } `
  else { "$env:APPDATA\openbitfun" }
$host
```

  下文以 `%APPDATA%\genmate` 书写路径；若你的探测结果为 openbitfun，请对应替换。关键目录：

  - 用户级 skill 目录：`%APPDATA%\genmate\skills`
  - 小应用目录：`%APPDATA%\genmate\data\miniapps\specflow-bridge`
  - 宿主日志：`%APPDATA%\genmate\logs\`

- 独立窗口壳：`genmate-miniapp-shell.exe`（openbitfun 换皮前为 `openbitfun-miniapp-shell.exe`），安装目录通常在 `%LOCALAPPDATA%\GenMate\` 或 `%LOCALAPPDATA%\OpenBitFun\`，按实际探测：

```powershell
Get-ChildItem "$env:LOCALAPPDATA\GenMate","$env:LOCALAPPDATA\OpenBitFun" -Filter "*miniapp-shell.exe" -ErrorAction SilentlyContinue
```

## 2. 解压与校验

```powershell
# 1) 校验 SHA256（与 .zip.sha256 文件内容对比）
Get-FileHash -Algorithm SHA256 -LiteralPath .\SpecFlow-0.8.0-win-x64.zip
Get-Content .\SpecFlow-0.8.0-win-x64.zip.sha256

# 2) 解压到可写本地目录（可含中文/空格）；不要解压到业务仓库，也不要在压缩包内直接运行
Expand-Archive .\SpecFlow-0.8.0-win-x64.zip -DestinationPath D:\
```

哈希不一致不要继续部署，重新获取发布包。

## 3. 桌面端启动与示例项目配置

解压目录中的 `config.json` 示例：

```json
{"demo":true,"port":42731,"io":"native","python":"python","gitPath":"","openbitfun":{"enabled":true,"autoSync":true}}
```

- `demo`：`true` 时首次启动自动生成示例规格仓 `data/demo-repo`（“园区会议室预约平台”项目 ROOM，需求 IR-001 → SR-001 → AR-001，用例 TC-001 等，问题单 ISS-001/ISS-002）并复制示例代码到 `data/demo-code`；已存在不覆盖。改 `false` 后使用自己的规格仓。
- `port`：本机服务端口；环境变量 `SPECFLOW_PORT`（1024–65535）优先。注意：**只要设置了 `SPECFLOW_PORT` 环境变量，该实例不会自动同步小应用**（视为测试/并行实例）。
- `io`：`native` 直接读写；内网透明加密环境可设 `python`（需要 python 在 PATH）。
- `gitPath`：留空用 PATH 中的 git。
- `openbitfun.enabled` / `openbitfun.autoSync`：启用宿主联动 / 启动时自动安装更新小应用（均默认开）。

启动与维护（在解压目录执行）：

```powershell
cd D:\SpecFlow
.\SpecFlow.exe            # 检查 node/git，后台启动服务并用独立窗口打开 http://127.0.0.1:42731/
.\SpecFlow.exe --doctor   # 环境自检，结果写入 logs\doctor.txt 并用记事本打开
.\SpecFlow.exe --stop     # 停止服务
```

- 日志：`logs\specflow.log`。窗口打不开时先看它，或直接用浏览器访问 `http://127.0.0.1:42731/`。
- 修改 `config.json` 后先 `--stop` 再重新启动。
- 数据在 `data/`（规格仓连接、示例仓、bridge 令牌），升级保留该目录即可。

## 4. 用户级 skill 安装

skill `sf`（流程）与 `sf-desktop`（与桌面端通信）需要安装到宿主用户级 skill 目录或业务项目：

```powershell
# 全局（用户级）：安装到 <宿主目录>\skills（即 %APPDATA%\genmate\skills）
cd D:\SpecFlow
node app\install-sf.mjs --global

# 项目级：安装到业务项目的 .agents\skills（在业务项目目录执行，或指定目标）
node app\install-sf.mjs --project

# 只检查不写入 / 检查并更新
node app\install-sf.mjs --global --check
node app\install-sf.mjs --global --update

# 宿主目录不在默认探测路径时，显式指定：
$env:SPECFLOW_HOST_DIR = 'D:\custom-host'
node app\install-sf.mjs --global
```

也可以在 SpecFlow 界面「OpenBitFun 集成」页点一键安装（等价效果）。

验证：在 genmate 中**新开一个会话**，输入 `/sf` 应能唤出技能。若新会话未加载到 skill，明确让 Agent 读取安装内容中指定的 `SKILL.md`（`%APPDATA%\genmate\skills\sf\SKILL.md` 与 `sf-desktop\SKILL.md`）。

## 5. 小应用安装与启动

### 5.1 自动安装/更新（默认，推荐）

SpecFlow 服务启动时自动把「SpecFlow 桥」小应用安装/更新到 `<宿主目录>\data\miniapps\specflow-bridge`（即 `%APPDATA%\genmate\data\miniapps\specflow-bridge`），已预置本机地址与令牌：

- 内容未变化时跳过；更新时保留小应用自身数据（`storage.json`、`tasks/`），并写入 `compiled.html` 占位文件（宿主打开时按 `source/` 重新编译）。
- **只要设置了 `SPECFLOW_PORT` 环境变量就不自动同步**（防测试实例污染宿主）；确需同步时同时设 `SPECFLOW_OPENBITFUN_AUTOSYNC=1`（`=0` 强制关闭）。`SpecFlow.exe` 启动器不设置该变量，正常双击使用不受影响。
- 手动触发：`npm run sync:openbitfun`（源码目录）或集成页「安装/更新到 OpenBitFun」按钮。
- **更新后必须在 genmate 中关闭并重新打开「SpecFlow 桥」**；首次安装后小应用列表里没有出现时，重启 genmate。

### 5.2 备选：手动导入

SpecFlow「OpenBitFun 集成」页 →「备选：生成导入包并打开文件夹」→ 在 genmate：首页 → 小应用 → **导入小应用** → **选择文件夹**，选中生成的目录。手动导入会产生随机 ID 副本，重复导入前先删除旧的「SpecFlow 桥」。

### 5.3 独立窗口命令行启动（调试/自动化）

复制一份启动记录再修改：

```powershell
$src = Get-ChildItem "$host\data\miniapp-desktop\launchers" -Recurse -Filter launch.json -ErrorAction SilentlyContinue | Select-Object -First 1
# $host 为第 1 节探测的宿主目录；复制后编辑 launch.json：
#   appId 改为 "specflow-bridge"，workspacePath 改为目标工作区绝对路径
Copy-Item $src.FullName D:\SpecFlow\launch-specflow-bridge.json
# 编辑后用窗口壳启动（路径按实际探测）：
& "$env:LOCALAPPDATA\GenMate\genmate-miniapp-shell.exe" --miniapp-launch "D:\SpecFlow\launch-specflow-bridge.json"
```

### 5.4 会话可见性

小应用启动的会话是**普通助手会话**，可在 OpenBitFun/genmate 的会话历史中继续对话：

- 2.0：走 `app.chat.open` + `app.chat.sendMessage`（助手普通会话）。
- 1.0.13：`app.agent.run(prompt, {sessionName, displayText})`，**不传 `appDataWorkspace`**，会话工作区为宿主注入的当前工作区，出现在会话历史/助手会话列表。

也可从任务「打开会话」进入右下角悬浮气泡介入（气泡输入即向同一会话补充指令）。已知限制：1.0.13 独立窗口下复用旧会话可能因宿主路径 `\\?\` 规范化差异报 workspace 不匹配，气泡补充指令会自动降级为新建会话。

## 6. 测试执行与对话调试

### 6.1 CLI（在解压目录执行）

```powershell
cd D:\SpecFlow
node app\cli.mjs list                     # 列出实体
node app\cli.mjs context AR-001           # 生成上下文（项目/AR/问题单编号均可）
node app\cli.mjs tasks list               # 待领取/进行中的任务
node app\cli.mjs tasks claim              # 领取任务并打印完整内容（可加任务ID、--by 名称）
node app\cli.mjs tasks report <id> --state running --message "开始处理"
node app\cli.mjs tasks report <id> --state done --message "完成说明"
node app\cli.mjs tasks report <id> --state failed --message "失败原因"
```

CLI 经本机服务通信，端口取 `SPECFLOW_PORT` 或 config.json。未领取任务保留 24 小时。

### 6.2 两种执行方式

- **主会话领取（默认，推荐）**：SpecFlow 点「执行」→ 任务入待领取队列（target=session）→ 在 genmate 任意主会话发送「领取 SpecFlow 任务」，该会话的 Agent 运行 `tasks claim` 领取并在当前会话执行、`tasks report` 回报。
- **小应用后台会话**：「执行」弹框中选「改用小应用后台会话」（target=miniapp）→ 小应用轮询领取并直接启动助手会话执行，气泡中可介入。小应用顶部「新建会话」可手动启动一个助手会话（不回报 SpecFlow），用于验证链路。

### 6.3 调试手段

- **探针小应用**：临时在 `<宿主>\data\miniapps\<probe-id>\` 建小应用，`ui.js` 里把 `Object.keys(app)`、API 调用结果与错误写入 `app.storage.set('probe', out)`，再读该目录 `storage.json`。这是定位宿主版本差异最快的方法。
- 日志：`%APPDATA%\genmate\logs\`（宿主 webview/app 日志）、SpecFlow 的 `logs\specflow.log`、小应用目录的 `storage.json`。
- 隔离实例验证（不污染宿主与正式数据）：

```powershell
$env:SPECFLOW_HOME = 'D:\sf-test'     # 隔离数据目录
$env:SPECFLOW_PORT = '42741'          # 隔离端口；注意：设置后该实例不会自动同步小应用
node D:\SpecFlow\app\server.mjs
```

## 7. 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| 端口被占用 | 改 `config.json` 的 `port`，或 `SpecFlow.exe --stop` 后重试 |
| 「未检测到宿主」/ skipped | `%APPDATA%\openbitfun` 与 `%APPDATA%\genmate` 都不存在：确认 genmate 已安装并至少运行过一次；非默认位置用环境变量 `SPECFLOW_HOST_DIR` 显式指定 |
| 打开小应用报 `Compiled HTML not found` | 小应用目录缺 `compiled.html`：在集成页重新执行「安装/更新到 OpenBitFun」（会写入占位文件） |
| `workspace does not match` | 1.0.13 独立窗口 `\\?\` 路径规范化差异导致复用失败；气泡补充指令会自动降级新建会话，或重新执行任务/改用主会话领取 |
| `/sf` 未加载 | skill 安装后要**新开**会话才生效；仍未加载时让 Agent 读 `%APPDATA%\genmate\skills\sf\SKILL.md` |
| 更新后小应用仍旧界面 | 已打开实例未重开：在 genmate 中关闭「SpecFlow 桥」再重新打开 |
| 小应用列表不出现 | 宿主启动时读取列表：重启 genmate |
| 找不到 node/git | 安装后重新打开终端或重新登录使 PATH 生效 |

清理：停止服务用 `SpecFlow.exe --stop`；删除解压目录与 `data/` 即完成卸载（宿主侧另需删除 `%APPDATA%\genmate\skills\sf*` 与 `data\miniapps\specflow-bridge`，按需）。

## 8. 小应用形态建议（明确结论）

- **不**把 SpecFlow 桌面端（Web 工作台）整体集成进小应用：小应用无本地端口、`net.fetch` 拦截回环地址、窗口尺寸与路由受限，三栏工作台/编辑器/静态资源体验会退化；桌面端已有独立窗口（Edge/Chrome app 模式）。
- **不**提供两版小应用：桥接版与全功能版会重复维护会话桥接、轮询、权限与宿主版本兼容（1.0.13 与 2.0 差异大），内网升级成本翻倍。
- 推荐形态：保持一个「SpecFlow 桥」小应用（任务轮询 + 启动助手会话 + 气泡介入）+ 主会话领取（默认）；桌面端继续用独立窗口打开 `http://127.0.0.1:42731/`。若后续要“应用内嵌工作台”，用桌面端窗口的 WebView/浏览器打开该地址，不放进小应用。
