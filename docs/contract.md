# SpecFlow 数据与接口契约（0.6.0）

代码是唯一事实；本文是按现状校对的摘要。

## 工作区与动作

Node.js 22+ 原生模块，仓内相对路径用 `/`。`core/dispatch.mjs` 同时供本机服务（`POST /api`，`{action,data}`）和 CLI 使用。

| action | 说明 |
| --- | --- |
| `state` | 返回 `root,branch,branches,head,writable,user,dirty,remote,log,diff,files,items,roots,appRoot,workflows,docKinds,legacyDocs`。未连接时 `root` 为空。`files` 是受管文本，不含 `users/` 与附件正文。`data.heavy===false` 只取轻量状态，`data.light===false` 强制重读 |
| `list` | 工作区标识、分支、head、写权限与实体 |
| `context` | `{code}`，接受项目、AR 或问题单编号 |
| `open/init/clone` | `{root,user,url?,branch?}`；打开已有仓默认切到 master，初始化或克隆使用空目录 |
| `switch/create` | `{head,branch}`；新建个人分支 `users/<user>/<topic>` |
| `sync/push` | `{head}` |
| `mutate` | 写入，见下；必须提交当前 `head`，在干净的本人分支写入并自动本地提交，失败先检查工作树 |
| `attachment` | `{code,id}` → `{name,base64}` |
| `assetsList` | `{code}` → `{assets}`（单个所有者） |
| `assetsAll` | `{project?}` → `{groups}`（见“静态资源”） |
| `assetRead` | `{path}` |
| `compare` / `roots` | 分支比较 / 配置仓库查找目录 |
| `bridgeEnqueue/bridgeStatus/bridgeClear/bridgeInfo`、`installSkills/skillsStatus/installMiniapp` | OpenBitFun 联动（`core/bridge.mjs`、`core/install.mjs`） |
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
  - IR → SR → AR 按 `parent` 编号相连；AR 与 issue 以 `projectIds` 关联项目；AR 以 `ac:[{code,title}]` 保存验收条件。
  - `status` 通用约定取值 draft / analyzing / developing / paused / done / archived（历史自由值原样保留）。
  - 创建项目 / AR / 问题单时按 `docKinds` 生成初始文档：项目 `spec/<key>.md`、AR `requirements/<IR>/<SR>/<AR>/<key>.md`、问题单 `issues/<code>/<key>.md`（六篇）。
- `delete`：`{head,op,code}`，可删 case、group、run、igroup。issue 不可删除。
  - 删 igroup：组内 issue 自动解组，子 igroup 上挂到被删组的父级。
  - 删用例分组 group：其子分组与用例上移到被删分组的上级（无上级则为未分组）。
  - 删用例级联删除执行记录与附件。
- `batch`：`{head,op,code,mode,projectIds}`，模式 add/remove/replace，仅修改目标需求及下级 AR 的关联。
- `doc`：`{head,op,path,text}`，正文不含元数据，保存时保留或生成头部。路径位于项目 `projects/<code>/spec/`、AR 目录、问题单 `issues/<code>/` 下。模板优先 `projects/<code>/templates/`，其次 `.specflow/templates/`。
- `asset`：`{head,op:'asset',action:'write'|'mkdir'|'rename'|'delete',path,...}`，见下节。
- `prompt`：`{head,op,name,text}`，个人提示词不通过 state 枚举。

### 问题单

issue 是顶层实体（`issues/<code>/issue.json`），以 `group` 归属 igroup，`projectIds` 关联项目。igroup 是多级分组（`issues/groups/<code>.json`），`parent` 指向另一 igroup 或空，禁止成环。

## 用例、分组与附件

- `case.parent` 指向 AR，`acIds` 只引用该 AR 的条件；`steps`、`expected` 必填，`example` 为文字示例。`parentCase` 是同 AR 下的上级用例编号（缺省或空串为顶层，不能成环）。`run.parent` 指向用例，结果 `passed/failed/blocked`，说明为 `evidence`。
- **group 嵌套**：`group` 条目（`cases/groups/<code>.json`）的 `parent` 是所属 AR（不可变）；其 `group` 字段 = 上级分组编号，必须是同一 AR 下的分组，禁止成环。移动分组 = `upsert` 修改其 `group`。用例的 `group` 可指向任意层级分组。分组不支持 `parentCase` 与附件。
- 附件 `uploads:[{name,base64}]` 仅用于保存用例，标准 Base64，不带 data URL 前缀。单次最多 32 个、解码后合计 8 MiB，HTTP JSON 总上限 16 MiB。只追加，不接受客户端覆盖 `attachments`。返回元数据 `{id,name,size,path}`；正文存于 AR 的 `cases/attachments/<用例编号>/<UUID>.b64`，与用例同次提交。读取用 `attachment`，不接收任意文件路径；普通快照不传附件正文。

## 静态资源

- 位置：项目 `projects/<code>/spec/assets/`、AR `requirements/<IR>/<SR>/<AR>/assets/`、问题单 `issues/<code>/assets/`。文本直存、二进制 base64，单文件 8 MiB。
- `assetsAll({project?})` → `{groups:[{owner:{code,type,title}, base, assets:[{path,rel,name,size,binary}]}]}`。`type` ∈ project / ar / issue；`base` 为该所有者资源目录（以 `/` 结尾，`path = base + rel`）。传 `project` 时只返回该项目、关联该项目的 AR 与问题单（含无资源的所有者）；不传返回全部。
- 引用写法：同所有者 `assets/<rel>`（相对文档所在目录）；跨所有者用仓库根相对完整路径 `projects/…/assets/<rel>`、`requirements/…/assets/<rel>`、`issues/…/assets/<rel>`。
- `rename`：重命名/移动资源时，完整路径引用在全仓受管 md 内改写，`assets/<rel>` 相对引用在所有者目录内改写；原始写法与 `%XX` 编码写法（空格、括号、`%`、`<>"`）都匹配，新路径统一按编码写回。

## 浏览器

- 页面模块导出 `render(el,ctx)`。`web/entities.mjs`：工作台、项目与需求；`web/issues.mjs`：问题单；`web/docs.mjs`：文档中心、知识、模板及右侧栏（工作流｜静态资源）；`web/cases.mjs`：用例；`web/editor.mjs`：所见即所得编辑器；`web/help.mjs`：帮助；`web/openbitfun.mjs`：OpenBitFun 集成；其他页面与导航由 `web/main.mjs` 管理。
- `ctx` 提供 `s,page,code,path,go,save,api,toast,copy,esc,setGuard`；`save` 自动附带 head 并刷新。业务输入须转义，只读状态禁用写入。
- 编辑器导出（`web/editor.mjs`）：
  - `editor(host, initial, ctx, onChange, options)` → 含 `read()`；`options.assets: async () => [{path,rel,name,size,owner:{code,type,title}}]`（`assetsAll` 摊平），`options.docPath` 为当前文档路径。
  - `markdown(area, text, esc, editing, opts)`：渲染，引用显示为 `a.sd-chip`。
  - `assetRef(asset, docPath)`：同所有者返回 `assets/<rel>`，否则返回 `asset.path`。
  - `resolveAsset(href, docPath)`：返回仓库根相对资源路径或 null（渲染与点击预览共用）。
  - `icon(key)`。

## 服务

API 只允许本机同源 POST，请求头 `X-SpecFlow: 1`。默认监听 `127.0.0.1:42731`；`SPECFLOW_PORT`（1024–65535）可指定端口，预检、Host、Origin 与启动地址使用同一端口。`SPECFLOW_HOST=0.0.0.0`（局域网模式）必须同时设置 `SPECFLOW_TOKEN`，请求携带 `x-specflow-token`；仅限可信内网。`/bridge/*` 为 OpenBitFun 桥接（token 鉴权、仅回环），`/sf-install.tgz` 提供技能安装包。

## 上下文（context）

`context({code})` 返回 `selected, indexes, templates, rules, specs, documents, requirements, projects, …`：

- `selected` 可为项目、AR 或问题单。选问题单时 `documents` 含 `issues/<code>/*.md` 全部文档（六篇及历史文档），`requirements` 为空，`projects` 取其 `projectIds`。
- 项目 `spec/` 下的 `index.md` 归 `indexes`，`rules` / `业务规则` / `features.md` 归 `rules`，其余 spec 顶层文档归 `specs`。
