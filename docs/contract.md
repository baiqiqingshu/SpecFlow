# SpecFlow 0.4 接口

## 工作区

Node.js 22+ 原生模块，仓内相对路径用 `/`。`core/dispatch.mjs` 同时供本机服务和 CLI 使用。`state` 返回 `root,branch,branches,head,writable,user,dirty,remote,log,diff,files,items,roots,appRoot,workflows`。未连接时 `root` 为空。`files` 是受管文本，不含 `users/` 和附件正文。`list` 返回工作区标识、版本、写权限与实体，`context` 接受项目或 AR 编号。

- `open/init/clone`：`{root,user,url?,branch?}`，打开已有仓默认切到 master，初始化或克隆使用空目录。
- `switch/create`：`{head,branch}`，新建个人分支 `users/<user>/<topic>`。`sync/push`：`{head}`。
- `mutate` 必须提交当前 `head`，在干净的本人分支写入并自动本地提交，失败时先检查工作树。`.local/` 保存本机状态，不随应用分发。

## 数据与写入

`mutate` 的操作按 `op` 区分：

- `upsert`：`{head,op,item,uploads?}`。实体含 `type,code,title,id,path`，新建不传 id，更新保留 id、编号、父级和类型。类型为 project、ir、sr、ar、case、run、issue、igroup。项目支持 `repositories:[{id,url,defaultBranch,kind}]` 和 `mode`（light、standard、strict）。IR → SR → AR 按 `parent` 编号相连，AR 与 issue 以 `projectIds` 关联项目，AR 以 `ac:[{code,title}]` 保存验收条件。issue 是顶层问题单实体（`issues/<code>/issue.json`，创建时生成 plan/delivery/cases-delta 三篇文档），以 `group` 归属 igroup；igroup 是多级问题单分组（`issues/groups/<code>.json`，`parent` 指向另一 igroup 或空，禁止成环）。`status` 通用状态字段约定取值 draft/analyzing/developing/paused/done/archived。
- `delete`：`{head,op,code}`，可删除 case、group、run、igroup；删 igroup 时组内 issue 自动解组、子 igroup 自动上挂到被删组的父级。issue 不可删除。
- `batch`：`{head,op,code,mode,projectIds}`，模式 add/remove/replace，仅修改目标需求及下级 AR 的关联。
- `doc`：`{head,op,path,text}`，正文不含元数据，保存时保留或生成头部。项目 `projects/<code>/spec/`、AR `requirements/<IR>/<SR>/<AR>/`、issue `issues/<code>/` 下的 Markdown 使用稳定的文件名。模板优先 `projects/<code>/templates/`，其次 `.specflow/templates/`。
- `asset`：`{head,op:'asset',action:'write'|'mkdir'|'rename'|'delete',path,...}`，管理 `projects/<code>/spec/assets/`、`requirements/.../assets/`、`issues/<code>/assets/` 下的静态资源；文本直存、二进制 base64，单文件 8 MiB；rename 同步替换 owner 范围内 md 引用。读取用 `assetsList({code})`/`assetRead({path})`。
- `prompt`：`{head,op,name,text}`，个人提示词不通过 state 枚举。

## 用例和附件

`case.parent` 指向 AR，`acIds` 只引用该 AR 的条件。`parentCase` 是同 AR 下的上级用例编号，缺省或空串为顶层，不能成环；不改变原 `cases/<code>.json` 路径。`steps`、`expected` 必填，`example` 为文字示例。`run.parent` 指向用例，结果 `passed/failed/blocked`，执行说明为 `evidence`。

`uploads:[{name,base64}]` 仅用于保存用例，传标准 Base64，不带 data URL 前缀。单次最多 32 个、解码后合计 8 MiB，HTTP JSON 总上限 16 MiB。只追加，不接受客户端覆盖 `attachments`。返回元数据 `{id,name,size,path}`；正文存于 AR 的 `cases/attachments/<用例编号>/<UUID>.b64`，与用例同次提交。读取用 `POST /api`，`{action:'attachment',data:{code,id}}`，`result` 为 `{name,base64}`，不接收任意文件路径。普通快照不传附件正文。

## 浏览器

页面模块导出 `render(el,ctx)`。`web/entities.mjs` 负责工作台、项目和需求，`web/issues.mjs` 负责问题单，`web/docs.mjs` 负责文档、知识和模板，`web/cases.mjs` 负责用例，其他页面和导航由 `web/main.mjs` 管理。`ctx` 提供 `s,page,code,path,go,save,api,toast,copy,esc,setGuard`；`save` 自动附带 head 并刷新。业务输入须转义，只读状态禁用写入。API 只允许本机同源 POST，请求头 `X-SpecFlow: 1`。监听地址固定为 `127.0.0.1`，默认端口 `42731`。环境变量 `SPECFLOW_PORT` 可指定 1024 至 65535 的十进制端口，预检、Host、Origin 和启动地址使用同一端口。
