# SpecFlow 数据与接口契约（0.7.1）

代码是唯一事实；本文是按现状校对的摘要。

## 工作区与动作

Node.js 20+ 原生模块，仓内相对路径用 `/`。`core/dispatch.mjs` 同时供本机服务（`POST /api`，`{action,data}`）和 CLI 使用。

| action | 说明 |
| --- | --- |
| `state` | 返回 `root,branch,branches,head,writable,user,dirty,remote,log,diff,files,items,roots,appRoot,workflows,docKinds,legacyDocs,serverStale`。未连接时 `root` 为空。`serverStale`：源码态下服务启动后 `server.mjs`、`cli.mjs`、`demo.mjs`、`core/*.mjs` 任一 mtime 变新即为 `true`（后台仍是旧代码，需重启服务；结果 2 秒内复用），发布态恒为 `false`。`files` 是受管文本，不含 `users/` 与附件正文。`data.heavy===false` 只取轻量状态，`data.light===false` 强制重读 |
| `list` | 工作区标识、分支、head、写权限与实体 |
| `context` | `{code}`，接受项目、AR 或问题单编号（见“上下文”） |
| `open/init/clone` | `{root,user,url?,branch?}`；打开已有仓默认切到 master，初始化或克隆使用空目录 |
| `switch/create` | `{head,branch}`；新建个人分支 `users/<user>/<topic>` |
| `sync/push` | `{head}` |
| `mutate` | 写入，见下；必须提交当前 `head`，在干净的本人分支写入并自动本地提交，失败先检查工作树 |
| `attachment` | `{code,id}` → `{name,base64}` |
| `assetsList` | `{code}` → `{assets}`（单个所有者） |
| `assetsAll` | `{project?}` → `{groups}`（见“静态资源”） |
| `assetRead` | `{path}` |
| `compare` / `roots` | 分支比较 / 配置仓库查找目录 |
| `bridgeEnqueue/bridgeRetarget/bridgeStatus/bridgeClear/bridgeInfo`、`installSkills/skillsStatus/installMiniapp/installMiniappHost` | OpenBitFun 联动（`core/bridge.mjs`、`core/install.mjs`）。`bridgeEnqueue` 入参 `{title,prompt,workflow,code,project,cwd?,target?}`，`target` 为 `session`（默认）或 `miniapp`，返回 `{id,duplicate?,target,pending,pendingSession,pendingMiniapp,claim,connected}`（`claim` 为可复制的领取指令）；`bridgeRetarget {id,target}` 仅改派待领取任务；`bridgeStatus` 返回 `{connected,lastPollAt,pending,pendingSession,pendingMiniapp,running,tasks[]}`，任务含 `target`、`state`（pending/claimed/running/done/failed）、`claimedAt`、`claimedBy`；`bridgeInfo` 另含 `claim`、`appRoot`、`nodePath`；`installMiniapp {open?}` 生成预置地址与令牌的导入包；`installMiniappHost {check?}` 把小应用直接安装/更新到 `%APPDATA%/openbitfun/data/miniapps/specflow-bridge/`，返回 `{status:installed|updated|unchanged|skipped,path,reason?,version?,others[],check?}`（见“服务”） |
| `doctor` | 环境自检文本 |

`.local/`（发布态 `data/`）保存本机状态，不随应用分发。

### state 中的文档类型

- `state.docKinds`：`{project:[{key,title,desc}], ar:[…], issue:[…]}`，来自 `core/doctypes.mjs`，是受管文档类型的唯一来源。前端不得硬编码类型列表。
  - project：`index, architecture, features, evolution`
  - ar：`requirement, design, delivery`
  - issue：`phenomenon, cause, solution, test-steps, delivery-report, update-report`
- `state.legacyDocs`：`{key: 中文名}`，历史文档（`rules, debt, database, business-rules, examples, cases, spec-delta, plan, cases-delta`）。不再自动创建；已存在文件继续可读、可编辑、可检索。

## 数据与写入（mutate）

`mutate` 的 `op`：

- `upsert`：`{head,op,item,uploads?}`。实体含 `type,code,title,id,path`，新建不传 id，更新保留 id、编号、父级与类型。类型：project、ir、sr、ar、case、group、run、issue、igroup。
  - 项目支持 `repositories:[{id,url,defaultBranch,kind}]` 和 `mode`（light、standard、strict）。
  - IR → SR → AR 按 `parent` 编号相连；AR 与 issue 以 `projectIds` 关联项目；issue 另以 `reqIds` 关联需求（IR/SR/AR 编号）；AR 以 `ac:[{code,title}]` 保存验收条件。
  - `status` 通用约定取值 draft / analyzing / developing / paused / done / archived（历史自由值原样保留）。
  - 创建项目 / AR / 问题单时按 `docKinds` 生成初始文档：项目 `spec/<key>.md`、AR `requirements/<IR>/<SR>/<AR>/<key>.md`、问题单 `issues/<code>/<key>.md`（六篇）。
- `delete`：`{head,op,code}`，可删 case、group、run、igroup。issue 不可删除。
  - 删 igroup：组内 issue 自动解组，子 igroup 上挂到被删组的父级。
  - 删用例分组 group：其子分组与用例上移到被删分组的上级（无上级则为未分组）。
  - 删用例级联删除执行记录与附件。
- `batch`：`{head,op,code,mode,projectIds}`，模式 add/remove/replace，仅修改目标需求及下级 AR 的关联。
- `doc`：`{head,op,path,text}`，正文不含元数据，保存时保留或生成头部。路径位于项目 `projects/<code>/spec/`、AR 目录、问题单 `issues/<code>/` 下。模板优先 `projects/<code>/templates/`，其次 `.specflow/templates/`。
- `docDelete`：`{head,op:'docDelete',path}`，删除已存在、被 Git 跟踪且有 `specflow: 1` 头部标记的 Markdown（含受管历史文档、项目模板和全局模板）。与 `doc` 共用文档路径白名单和写入限制；只提交该文件的删除，不影响所属实体或资源。
- `asset`：`{head,op:'asset',action:'write'|'mkdir'|'rename'|'delete',path,...}`，见下节。
- `prompt`：`{head,op,name,text}`，个人提示词不通过 state 枚举。

### 问题单

issue 是顶层实体（`issues/<code>/issue.json`），界面为扁平列表：

- `projectIds: string[]`：关联项目（一般一个）。
- `reqIds: string[]`：关联需求，元素为 IR/SR/AR 编号；引用必须存在且类型为 ir/sr/ar（否则报“引用了不存在的需求”）；旧数据无该字段时归一化为 `[]`。
- `status` 中挂起为 `suspended`（需求为 `paused`），其余同通用取值。
- 兼容保留：igroup（`issues/groups/<code>.json`，`parent` 指向另一 igroup 或空，禁止成环）与 issue 的 `group` 字段后端仍校验、可删除（删除时组内 issue 解组），但界面不再展示或新建，示例数据也不再使用。

## 用例、分组与附件

- `case.parent` 指向 AR，`acIds` 只引用该 AR 的条件；`steps`、`expected` 必填，`example` 为文字示例。`parentCase` 是同 AR 下的上级用例编号（缺省或空串为顶层，不能成环）。`run.parent` 指向用例，结果 `passed/failed/blocked`，说明为 `evidence`。
- **group 嵌套**：`group` 条目（`cases/groups/<code>.json`）的 `parent` 是所属 AR（不可变）；其 `group` 字段 = 上级分组编号，必须是同一 AR 下的分组，禁止成环。移动分组 = `upsert` 修改其 `group`。用例的 `group` 可指向任意层级分组。分组不支持 `parentCase` 与附件。
- 附件 `uploads:[{name,base64}]` 仅用于保存用例，标准 Base64，不带 data URL 前缀。单次最多 32 个、解码后合计 8 MiB，HTTP JSON 总上限 16 MiB。只追加，不接受客户端覆盖 `attachments`。返回元数据 `{id,name,size,path}`；正文存于 AR 的 `cases/attachments/<用例编号>/<UUID>.b64`，与用例同次提交。读取用 `attachment`，不接收任意文件路径；普通快照不传附件正文。

## 静态资源

- 位置：项目 `projects/<code>/spec/assets/`、AR `requirements/<IR>/<SR>/<AR>/assets/`、问题单 `issues/<code>/assets/`。文本直存、二进制 base64，单文件 8 MiB。
- `assetsAll({project?})` → `{groups:[{owner:{code,type,title}, base, assets:[{path,rel,name,size,binary}]}]}`。`type` ∈ project / ar / issue；`base` 为该所有者资源目录（以 `/` 结尾，`path = base + rel`）。传 `project` 时只返回该项目、关联该项目的 AR 与问题单（含无资源的所有者）；不传返回全部。
- 引用写法：同所有者 `assets/<rel>`（相对文档所在目录）；跨所有者用仓库根相对完整路径 `projects/…/assets/<rel>`、`requirements/…/assets/<rel>`、`issues/…/assets/<rel>`。
- 桌面编辑器粘贴图片使用现有 `asset/write` API，把原始图片存为所属对象的 `assets/img/<生成文件名>`，再插入 Markdown 引用。项目模板使用项目的 `spec/assets/img/`；全局模板没有可写的资源所有者。
- `rename`：重命名/移动资源时，完整路径引用在全仓受管 md 内改写，`assets/<rel>` 相对引用在所有者目录内改写；原始写法与 `%XX` 编码写法（空格、括号、`%`、`<>"`）都匹配，新路径统一按编码写回。

## 浏览器

- 页面模块导出 `render(el,ctx)`。`web/entities.mjs`：工作台、需求管理、项目管理；`web/issues.mjs`：问题单；`web/docs.mjs`：模板管理页 + 文档就地管理导出 + 右侧栏（工作流｜静态资源）；`web/skills.mjs`：技能工作流；`web/cases.mjs`：用例；`web/editor.mjs`：所见即所得编辑器；`web/help.mjs`：帮助；`web/openbitfun.mjs`：OpenBitFun 集成；`web/ui.mjs`：列表公共展示；其他页面与导航由 `web/main.mjs` 管理。
- 导航页面键：`home, needs, issues, projects, cases, skills, templates, git, settings, bitfun, help`。`go('docs'|'knowledge', code, path)` 为兼容入口，按对象类型改投 projects / issues / needs（只有路径时按目录前缀找所属对象）。
- `ctx` 提供 `s,page,code,path,go,save,mutate,api,toast,copy,esc,setGuard`；`save` 自动附带 head、合并实体并刷新，`mutate` 写入但不合并实体、不重绘。业务输入须转义，只读状态禁用写入。
- 文档就地管理（`web/docs.mjs`）：`docList(s,item)` → `[{path,key,title,desc,exists,core,legacy}]`（核心文档含未创建，其后为目录下其他 .md；IR/SR 返回 `[]`）；`mountDoc(host,ctx,path)` → `{edit,flush,owner}`；`mountDocCards(host,ctx,item)`；`mountSide(host,ctx,subject,path)`；`newDocDialog(ctx,item,opener)`；`createDoc(ctx,item,key,title)`；辅助 `pageOf(item)`、`docDirOf(item)`、`ownerOf(s,path)`。
- 列表编号（`web/ui.mjs`）：`codeTitle(code,title,{pre,post,mark})` 输出“小字编号在上、标题在下”，两者都带复制图标；`copyIcon(text,label)`；`main.mjs` 在捕获阶段统一处理 `[data-copy-text]` 点击复制。
- 编辑器导出（`web/editor.mjs`）：
  - `editor(host, initial, ctx, onChange, options)` → 含 `read()`；`options.assets: async () => [{path,rel,name,size,owner:{code,type,title}}]`（`assetsAll` 摊平），`options.docPath` 为当前文档路径。
  - `markdown(area, text, esc, editing, opts)`：渲染，引用显示为 `a.sd-chip`。
  - `assetRef(asset, docPath)`：同所有者返回 `assets/<rel>`，否则返回 `asset.path`。
  - `resolveAsset(href, docPath)`：返回仓库根相对资源路径或 null（渲染与点击预览共用）。
  - `icon(key)`。

## 服务

API 只允许本机同源 POST，请求头 `X-SpecFlow: 1`。默认监听 `127.0.0.1:42731`；`SPECFLOW_PORT`（1024–65535）可指定端口，预检、Host、Origin 与启动地址使用同一端口。`SPECFLOW_HOST=0.0.0.0`（局域网模式）必须同时设置 `SPECFLOW_TOKEN`，请求携带 `x-specflow-token`；仅限可信内网。`/bridge/*` 为 OpenBitFun 桥接（token 鉴权、仅回环；令牌用 `X-SpecFlow-Token` 头或 `?token=`）：`GET /bridge/ping`；`GET /bridge/poll?wait=&max=`（仅返回 `target=miniapp` 的待处理任务）；`GET /bridge/claim?id=<可选，支持≥6位前缀>&by=<可选>`（主会话领取，返回最早的 `target=session` 待领取任务或指定 id，置为 running，返回 `{ok,task:{id,title,code,project,workflow,cwd,prompt,...}|null}`，已领取的任务可按 id 重读）；`GET /bridge/list`（session 任务的待领取/进行中摘要，不含 prompt）；`GET|POST /bridge/report {id,state:pending|claimed|running|done|failed,message?,sessionId?}`。CLI：`node cli.mjs tasks list | tasks claim [id] [--by 名称] | tasks report <id> --state running|done|failed --message "…"`（旧 `report <id> <state> [说明]` 仍可用）。session 任务不会被小应用拿走，未领取 24 小时过期，`/sf-install.tgz` 提供技能安装包。

小应用自动安装：服务启动时执行一次 `installMiniappToHost`（源码态另监听 `openbitfun-app/` 变更）。只替换目标目录中的 `source/`、`package.json`、`meta.json`、`compiled.html`、`.specflow-sync.json`，保留 `storage.json`、`tasks/` 等应用数据；`compiled.html` 写入非空占位文件（宿主 `get_miniapp` 先读它再按 `source/` 重新编译，删除会导致 `Compiled HTML not found`）；内容哈希不变则跳过；OpenBitFun 未安装则跳过。`config.json` 的 `openbitfun.autoSync`（默认 `true`）或 `openbitfun.enabled:false` 关闭；只要设置了 `SPECFLOW_PORT` 环境变量（不论端口是否与配置相同）就不自动同步；`SPECFLOW_OPENBITFUN_AUTOSYNC=1/0` 强制开/关。`SpecFlow.exe` 启动器不设置 `SPECFLOW_PORT`，正常使用不受影响。小应用收到 `target=miniapp` 任务或点“新建会话”时直接启动助手 Agent 会话：2.0 用 `app.chat.open` + `app.chat.sendMessage`（助手普通会话）；1.0.13 用 `app.agent.run(prompt,{sessionName,displayText,appDataWorkspace:'assistant'})`（不传 sessionId/workspacePath）新建并启动，再 `app.chat.focusSession(sessionId)` 在悬浮助手气泡中打开；气泡补充指令复用同一会话，独立窗口复用失败时降级新建。

宿主根目录按 `SPECFLOW_HOST_DIR` → 已存在的 `%APPDATA%/openbitfun` → 已存在的 `%APPDATA%/genmate` → 默认 openbitfun 探测。`node cli.mjs miniapp install` 先验证当前实例的 `/bridge/ping`（`auth:true`），再调用 `installMiniappHost`。1.0.13 的小应用会话是宿主隐藏会话，不进左侧会话历史；主会话领取不受影响。

本机模式下，配置 `openbitfun.native.enabled:true` 后，工作台的 `bridgeEnqueue`（`target=session`）转由桌面外部控制处理。服务端仅访问 `127.0.0.1:<端口>/v1`，从实例数据目录的 `openbitfun-controller.token` 读取独立授权凭据。`/workspaces` 确认授权工作区后，持久化 `target=native` 与任务 ID，再以 ID 作为幂等键调用 `POST /turns`；收到会话和回合 ID 后调用 `POST /turns/{id}/open`。返回 `{native:true, opened}` 区分提交成功与窗口是否成功唤起。不自动回退、不会把任务交给小应用或手动领取；原生任务仍可用 `tasks report` 回报。

## 上下文（context）

`context({code})` 返回 `selected, indexes, templates, rules, specs, documents, requirements, projects, …`：

- `selected` 可为项目、AR 或问题单。选问题单时：
  - `documents` 含 `issues/<code>/*.md` 全部文档（六篇及历史文档），以及关联 AR 的文档；
  - `requirements` 为 `reqIds` 中的 AR，以及 `reqIds` 中 IR/SR 下的全部 AR（按 AR 方式纳入，含验收覆盖）；
  - `projects` 为 `projectIds` ∪ 上述 AR 的 `projectIds`；
  - `links: {projects, requirements}`：问题单**直接**关联的项目与需求（含没有 AR 的 IR/SR），仅问题单返回。
- 项目 `spec/` 下的 `index.md` 归 `indexes`，`rules` / `业务规则` / `features.md` 归 `rules`，其余 spec 顶层文档归 `specs`。
