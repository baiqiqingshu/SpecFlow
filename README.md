# SpecFlow · 研发工作台

用一个独立 Git 仓管理项目规范、需求、问题单、用例与验证记录；文档直接挂在需求 / 问题单 / 项目上就地查看与编辑。浏览器（桌面端用独立应用窗口）访问本机服务，保存生成本地提交；连接内网 Git 后可在个人分支协作。应用源码仓与规格数据仓是两个不同的仓库。

## 使用发布包（Windows x64）

1. 系统 PATH 中需有 **Node.js 20+** 与 **Git**（发布包不内置，复用你本机 `~/.ssh` 与 Git 登录状态）。
2. 从 [Releases](https://github.com/baiqiqingshu/SpecFlow/releases/latest) 下载 `SpecFlow-<版本>-win-x64.zip` 与 `.sha256`，核对后完整解压到可写目录。
3. 双击 `SpecFlow.exe`：缺少 node/git 时有中文提示；否则后台启动服务并打开独立窗口。`config.json` 默认 `demo:true`，首次启动自动生成会议室预约示例（`data/demo-repo`、`data/demo-code`）。
4. `SpecFlow.exe --stop` 停止服务，`SpecFlow.exe --doctor` 环境自检（写入 `logs/doctor.txt`）。命令行：`node app\cli.mjs list`。

详见 [安装与使用](docs/安装与使用.md) · [数据和接口](docs/contract.md) · [开发交接](docs/开发交接.md)。

## 用一条指令推进需求

在加载新版 `sf` 的 Agent 会话输入 `/sf help`，或在工作台「帮助」查看路线。已有 AR 可直接选一条（把 AR123 换成实际编号）：

- `/sf quick AR123`：小改动，核实范围后实现、验证并总结。
- `/sf standard AR123`：日常需求，含设计、用例和代码评审。
- `/sf full AR123`：复杂需求，增加访谈、规范核对、演示、对账和规范回写，按需使用内网工具。

只做一步仍可用 `/sf design AR123` 等原命令。组合不代表授权写入、发布或部署。旧安装需更新技能并重新打开会话。详见 [路线与内网提示词说明](docs/实施说明-0.8.5.md)。

## 架构

- `server.mjs`：本机 HTTP 服务（默认 `127.0.0.1:42731`，端口取 `SPECFLOW_PORT` 或 `config.json`），`POST /api` 分发到 `core/dispatch.mjs`；`/bridge/*` 为 OpenBitFun 桥接；`/sf-install.tgz` 提供技能安装包。
- `core/`：Git 与规格仓读写（`git.mjs`、`model.mjs`）、上下文（`context.mjs`）、配置与路径（`config.mjs`）、文件读写转接（`fsio.mjs`）、自检（`doctor.mjs`）、桌面端联动（`bridge.mjs`、`desktop.mjs`、`install.mjs`）。
- `web/`：浏览器端 ES 模块，入口 `main.mjs`（导航：工作台、需求管理、问题单、项目管理、测试用例、技能工作流、模板管理、版本仓库、本机设置、OpenBitFun 集成、帮助）。
- `cli.mjs`：与工作台共用同一规格仓的命令行。
- `launcher/SpecFlow.cs`：桌面启动器，由 `csc.exe` 编译为 `SpecFlow.exe`。
- `bridge/`、`.agents/skills/`（`sf`、`sf-desktop`）、`openbitfun-app/`、`demo/`：随包资源。`openbitfun-app/` 是 OpenBitFun 小应用“SpecFlow 桥”，服务启动时自动安装/更新到 OpenBitFun（`config.json` 的 `openbitfun.autoSync:false` 可关闭；设置了 `SPECFLOW_PORT` 环境变量的实例不自动同步，`SPECFLOW_OPENBITFUN_AUTOSYNC=1` 强制；`SpecFlow.exe` 启动器不设置该变量，正常使用不受影响），无需手动导入。

## 源码运行与打包

需要 Node.js 20+ 和 Git。

```bat
npm install
npm start            :: 源码运行，数据在 .local/（改了后台代码需重启，顶栏会提示）
npm run sf -- list   :: CLI
npm run build        :: esbuild 编译到 dist/app（server.mjs、cli.mjs、web/app.js、web/app.css、web/index.html）
npm run package      :: 构建并生成 dist/SpecFlow-<版本>-win-x64.zip 与 .sha256
```

发布目录布局：`SpecFlow.exe`、`config.json`、`app/`、`bridge/`、`skills/`、`openbitfun/`、`demo/`、`docs/`、`README.txt`，不含源码、`.git`、`.local`、`node_modules`。路径约定：发布态数据在 `data/`，源码态在 `.local/`（见 `core/config.mjs`）。

OpenBitFun/GenMate 的安装与启动步骤见 [Agent 部署说明书](docs/Agent部署说明书.md)。若需在 OpenBitFun 1.0.13 主会话历史中保存任务，请用主会话领取，不用小应用后台会话。

仅在可信单用户机器上使用，不要转发本机端口。远程访问权限、分支保护、备份及审批由内网 Git 平台和所在组织管理。
