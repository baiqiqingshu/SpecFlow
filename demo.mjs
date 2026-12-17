import {execFileSync} from 'node:child_process'
import {cpSync,lstatSync,mkdirSync,rmSync} from 'node:fs'
import {basename,join,resolve} from 'node:path'
import {dispatch} from './core/dispatch.mjs'
import {config,dataDir,homeDir} from './core/config.mjs'
import {docKinds} from './core/doctypes.mjs'

const branch='users/demo/booking'
const stat=path=>lstatSync(path,{throwIfNoEntry:false})

export function ensureDemo(dir=dataDir()){
  const root=resolve(dir,'demo-repo'),code=resolve(dir,'demo-code'),seed=join(homeDir(),'demo','code'),spec=join(homeDir(),'demo','spec')
  if(!stat(code) && stat(seed)) cpSync(seed,code,{recursive:true})
  if(stat(root)) return {root,branch,created:false}
  mkdirSync(dir,{recursive:true})
  // Only clean up on failure if this call created the repository directory.
  try { mkdirSync(root) } catch(e) {
    if(e.code==='EEXIST') return {root,branch,created:false}
    throw e
  }
  try { stat(spec) ? preset(root,spec) : demo(root) } catch(e) { rmSync(root,{recursive:true,force:true});throw e }
  return {root,branch,created:true}
}

function preset(root,spec){
  const initial=dispatch('init',{root,user:'demo'})
  dispatch('create',{branch,head:initial.head})
  cpSync(spec,root,{recursive:true})
  const git=(...args)=>execFileSync(config().gitPath||'git',['-c','user.name=demo','-c','user.email=demo@specflow.invalid',...args],{cwd:root,stdio:'ignore',windowsHide:true})
  git('add','-A')
  git('commit','-m','载入示例数据')
}

function demo(root){
  const initial=dispatch('init',{root,user:'demo'})
  let {head}=dispatch('create',{branch,head:initial.head})
  function save(data){
    const result=dispatch('mutate',{...data,head})
    head=result.head
    return result.item
  }
  const add=item=>save({op:'upsert',item})
  const dirOf=item=>item.path.slice(0,item.path.lastIndexOf('/'))
  function documents(dir,type,bodies){
    const kinds=docKinds[type]
    if(kinds.length!==Object.keys(bodies).length || kinds.some(({key})=>!Object.hasOwn(bodies,key))){
      throw Error(`示例 ${type} 文档与受管类型不一致`)
    }
    for(const {key,title} of kinds) save({op:'doc',path:`${dir}/${key}.md`,text:`# ${title}\n\n${bodies[key].trim()}\n`})
  }
  const project=add({type:'project',code:'ROOM',title:'园区会议室预约平台'})
  const projectDir=dirOf(project)
  for(const [type,bodies] of Object.entries(projectTemplates)) documents(`${projectDir}/templates`,type,bodies)

  const ir=add({type:'ir',code:'IR-001',title:'员工能在会前锁定空闲会议室，避免多人抢占'})
  const sr=add({type:'sr',code:'SR-001',parent:ir.code,title:'按会议室和时间段检查预约冲突'})
  const mod='会议室预约'
  const ar=add({type:'ar',code:'AR-001',status:'analyzing',parent:sr.code,projectIds:[project.code],module:mod,title:'提交预约时拦截重叠时段，允许相邻场次',ac:[
    {code:'AC-01',title:'提交空闲时段成功，且仅新增一条已确认预约'},
    {code:'AC-02',title:'同一会议室时段重叠时提示“时段冲突”，不新增记录且原记录不变'},
    {code:'AC-03',title:'一场结束时间等于另一场开始时间时允许预约'},
    {code:'AC-04',title:'不同会议室可在同一时段各自接受预约'},
    {code:'AC-05',title:'开始时间等于或晚于结束时间时拒绝提交且不新增记录'}
  ]})
  const cases=[
    {code:'TC-001',title:'预约空闲会议室',acIds:['AC-01'],steps:'清空原型记录（生产验收使用无预约的测试日期）。员工 A 提交海棠厅 09:00–10:00，再查询该厅预约。',expected:'提交成功；该厅仅有一条属于 A 的 09:00–10:00 记录。生产验收还须确认日历显示为已确认。',example:"book('海棠厅', '09:00', '10:00', 'a') → ok: true"},
    {code:'TC-002',parentCase:'TC-001',title:'拒绝部分重叠的预约',acIds:['AC-02'],steps:'仅保留 TC-001 的记录。员工 B 在同日提交海棠厅 09:30–10:30，再查询该厅预约。',expected:'返回“时段冲突”，没有新增记录；A 的记录和起止时间不变。',example:"book('海棠厅', '09:30', '10:30', 'b') → ok: false"},
    {code:'TC-003',parentCase:'TC-001',title:'允许首尾相接的预约',acIds:['AC-03'],steps:'仅保留 TC-001 的记录。提交海棠厅 10:00–11:00 和 08:00–09:00，再查询该厅预约。',expected:'两笔提交均成功；按时间看三场首尾相接，互不重叠。',example:'CLI 演示 10:00–11:00；08:00–09:00 可用同一原型入口手工验证。'},
    {code:'TC-004',parentCase:'TC-001',title:'不同会议室独立占用',acIds:['AC-04'],steps:'仅保留 TC-001 的记录，提交同日玉兰厅 09:00–10:00，再分别查询两间会议室。',expected:'玉兰厅提交成功；两厅各有一条记录，海棠厅原记录不变。'},
    {code:'TC-005',title:'拒绝空区间与倒序区间',acIds:['AC-05'],steps:'清空记录。分别提交海棠厅 10:00–10:00 和 10:00–09:00，再查询该厅预约。',expected:'原型两次均抛出“开始时间必须早于结束时间”，无新增记录；生产接口应返回参数错误。'},
    {code:'TC-006',parentCase:'TC-001',title:'拒绝覆盖或完全相同的时段',acIds:['AC-02'],steps:'仅保留 TC-001 的记录。分别提交海棠厅 08:30–10:30、09:15–09:45 和 09:00–10:00。',expected:'三次均返回“时段冲突”；查询仍只得到 A 的原记录。'}
  ]
  for(const item of cases) add({type:'case',parent:ar.code,module:mod,...item})

  documents(`${projectDir}/spec`,'project',{
    index:`
## 概述

**${project.code} · ${project.title}**：员工选择会议室和时段，避免把同一空间同时承诺给两场会议。规格从 ${ir.code} 经 ${sr.code} 下钻到 ${ar.code}。

- **随包原型**：Node 命令行和内存预约数组，用来观察预约规则、串联 AR 与用例；没有界面、预约服务或数据库。
- **生产设计（未实现）**：日历、预约服务和持久存储；下面的规范与问题单将生产目标与原型行为分别标注。

## 规范索引

- **架构与数据库**：原型代码边界、计划的数据表和事务策略。
- **功能与业务规则**：单次预约口径、输入输出示例及关联用例。
- **演进与技术债**：待实现能力和问题单入口。
- **需求说明、设计方案、交付说明**：进入 ${ar.code} 查看该需求的范围、取舍、验证与规范变更。

## 项目规则

- 区分代码已有行为、未来设计与实测结果；记录验证环境及证据，草稿不得标记为已通过。
- 行为变更先明确适用范围和 AC，再更新 AR 下的结构化用例；验收后把长期规则同步到项目规范，不再维护一份平行的用例正文。

## 术语

- **已确认预约**：生产设计中提交成功、占用时段的记录；原型中对应成功写入的内存记录，没有状态字段。
- **半开区间**：包含开始、不含结束。时段相接不等于重叠。`,
    architecture:`
## 当前原型

\`src/cli.mjs\` 依次调用 \`book\`，最后调用 \`list\` 打印海棠厅预约。\`src/booking.mjs\` 在进程内按房间和区间扫描数组，\`reset\` 清空状态。退出进程即丢失预约；不存在日期、取消状态、网络接口、数据库或跨进程一致性。

## 生产架构（设计，未实现）

日历 → 预约服务 → PostgreSQL（拟用）。日历提交日期和时段、展示已确认结果；服务负责授权、北京时间校验和冲突响应；数据库提供持久化及事务。日历上的空闲状态不是提交保证。取消与日历刷新属于后续生命周期能力。

## 数据库设计（拟定）

| 表 | 关键字段 | 约束与用途 |
| --- | --- | --- |
| room | id、name | id 为主键；以房间行作为同一会议室写入的锁定点 |
| booking | id、room_id、employee_id、starts_at、ends_at、status | id 为主键；room_id 引用 room；员工编号来自认证；起止为带时区时间戳，要求 ends_at > starts_at；仅 CONFIRMED 占用，CANCELLED 留存但不占用 |

拟为已确认记录建立 (room_id, starts_at) 部分索引，缩小候选集，仍需比较 ends_at。索引只做加速，不能替代冲突保护。所有改变占用的写路径应在同一事务中先锁房间，再读写该厅预约，详见 ${ar.code} 的设计方案。`,
    features:`
## 功能清单

| 功能 | 当前原型 | 生产目标 |
| --- | --- | --- |
| 单次提交与冲突判定 | 已有 \`book\` 和 \`list\`，仅进程内 | 日期、权限、持久化提交及日历展示，待实现 |
| 取消后释放时段 | 无取消操作或状态 | 取消提交成功后不再占用，日历随之更新；不属 ${ar.code} |

## 业务规则

- 生产首期只允许同一北京时间自然日内的单次预约；时刻使用 24 小时制 HH:mm，精确到分钟，开始必须早于结束。原型输入是预先规范化的字符串，不解析日期或时间格式。
- 判断冲突时只比较同一会议室的已确认预约：新区间开始 < 原区间结束，且原区间开始 < 新区间结束。相邻时段和不同会议室互不占用。
- 冲突不得更改原预约；生产日历应保留当前输入供改选，并且不得返回其他员工的身份。

## 示例

设海棠厅已有 09:00–10:00 的预约：再约 09:30–10:30 或 08:30–10:30 都会冲突；同厅 10:00–11:00 可接续；玉兰厅 09:00–10:00 不受影响；10:00–10:00 不是有效区间。

## 验收用例索引

用例步骤和预期以 ${ar.code} 下的结构化用例为准。子用例重用 TC-001 的基线，每次应独立准备数据。

${cases.map(c=>`- ${c.code} ${c.title}（${c.acIds.join('、')}${c.parentCase?`，基线：${c.parentCase}`:''}）`).join('\n')}`,
    evolution:`
## 演进记录

- 原型已有单进程预约、冲突响应和按房间查询，用于展示半开区间规则。
- 生产第一步是持久化的单次提交；周期预约需另定冲突策略（整批拒绝或逐日确认），不进入 ${ar.code}。

## 技术债清单（生产设计待办）

| 工作项 | 风险与验证条件 |
| --- | --- |
| 同厅高峰排队（ISS-001） | 预约服务落地后采集锁等待和查询耗时；在约定负载下只允许一个重叠请求写入且满足响应目标 |
| 取消与日历一致性（ISS-002） | 取消能力落地后，确认服务端释放、刷新读模型并回归无关预约不变 |

两条问题单均为生产场景演练，不是本地原型缺陷或线上事件记录。`
  })

  documents(dirOf(ar),'ar',{
    requirement:`
## 背景

需求链路：${ir.code} → ${sr.code} → ${ar.code}（${project.code}）。两名员工可能同时看到同一会议室空闲；列表只是参考，提交时才应给出最终确认。逐分钟封锁或把边界视为重叠都会误拒紧邻的会议。

## 范围

本次只定义单次预约的输入顺序、按会议室判定、拒绝冲突及记录留存。取消、改签、周期预约和跨日预约不在本 AR。原型演示顺序调用；生产验收另需覆盖实际提交链路和竞态。

## 验收标准

${ar.ac.map(a=>`- ${a.code} ${a.title}`).join('\n')}`,
    design:`
## 方案与取舍

使用半开区间 [start, end)。两个区间重叠当且仅当同厅且 \`newStart < existingEnd && existingStart < newEnd\`；因此能够拦截部分重叠、包含及相同场次，不误拒相邻场次。

**原型已实现**：\`overlaps(a, b)\` 比较房间和规范化时刻字符串；\`book(room, start, end, user)\` 校验 start < end 后扫描数组。同一个同步调用内先查后写，只保证当前进程内的顺序演示，不能说明并发服务的正确性。

## 接口

- 原型成功返回 \`{ok: true, item}\`，冲突返回 \`{ok: false, reason, conflict}\`，非法区间抛错；\`list(room)\` 可用于核对内存结果。
- 生产拟采用 \`POST /bookings\`，提交 roomId、日期和起止时刻，员工身份来自会话；成功返回 201 和预约编号，冲突返回 409 与“时段冲突”，非法输入返回 400。不得把原型的冲突对象直接暴露给调用方。

## 数据与事务（生产设计，未实现）

先校验北京时间输入并转换为绝对时间。在 READ COMMITTED 事务中锁定目标 room 行，再以新语句查询同厅已确认预约。命中则不写入；否则插入并提交，再响应成功。任何修改占用的入口都须遵循同一锁约定。相比无锁的先查后写，这能避免两个事务同时查到空档；相比全局锁，不阻塞其他会议室的写入。

## 风险与验证

热门房间可能排队；记录锁等待和查询耗时，不在锁内调用外部服务。遇到数据库超时不得伪装成冲突或成功。生产验收需从两个独立连接并发提交重叠时段，核对一成一拒和最终唯一的持久化记录。`,
    delivery:`
## 交付内容

示例交付范围是 Node 内存原型、${ar.code}、关联用例及项目规范，不包含日历、网络服务或数据库部署。CLI 只打印固定输入的返回值和最终列表，不是自动化测试。

## 验证结果

种子不预填通过记录；下表为验证入口和预期。运行后应把实际结果和证据记在对应的用例运行记录中。

| AC | 验证入口 | 应观察到 |
| --- | --- | --- |
| AC-01 | TC-001，CLI | 空闲提交返回成功，加入一条记录 |
| AC-02 | TC-002（CLI），TC-006（手工调用） | 拒绝部分重叠、包含和相同场次；不更改既有记录 |
| AC-03 | TC-003（CLI 演示后接，手工补前接） | 首尾相接可分别提交 |
| AC-04 | TC-004，手工调用 | 同时段不同房间各有一条记录 |
| AC-05 | TC-005，手工调用 | 空区间与倒序区间抛错，且无写入 |

日历刷新、持久化以及并发下的“一成一拒”尚无可用的生产实现或实测证据，不以 CLI 输出替代。

## 规范变更

示例已把“同一时段不可重复预约”明确为“同一会议室的已确认预约不得重叠，允许首尾相接”，见 ${project.code} 的「功能与业务规则」。待生产接口落地后，才在「架构与数据库」把经验证的接口和事务策略从拟定改为实际。`
  })
  for(const {documents:bodies,...issue} of issueExamples){
    const item=add({type:'issue',...issue,projectIds:[project.code]})
    documents(dirOf(item),'issue',bodies)
  }
  console.log(`已选中示例仓库：${root}\n个人分支：${branch}\n${project.title}：${ir.code} → ${sr.code} → ${ar.code}，共 ${cases.length} 条用例，${issueExamples.length} 条问题单示例`)
}

// 新建 ROOM 下的 AR 或问题单时复用这些项目模板，而不是复制示例正文。
const projectTemplates={
  ar:{
    requirement:`
## 背景

填写来源 IR/SR、使用者遇到的问题，以及现有行为为什么不满足需要。

## 范围

分别写本次改动、明确不做的行为，以及原型与生产的适用边界。

## 验收标准

逐条填写可观察的结果并与 AR 的 AC 编号对应；把执行步骤和预期记录为关联用例。`,
    design:`
## 方案与取舍

写明现有实现、拟改动以及备选方案。涉及预约时明确房间、区间和有效状态范围。

## 接口与数据

描述输入、成功和失败响应、数据约束，以及哪些逻辑仅为生产设计。

## 风险与验证

写清事务边界、并发风险、异常行为，以及验证和回退方式。不涉及的项注明原因。`,
    delivery:`
## 交付内容

记录实际变更、版本或分支及未交付的部分。

## 验证结果

按 AC 列出环境、关联用例、实测结果和证据；明确标记未执行项，不以预期替代实测。

## 规范变更

注明待同步或已同步的项目规范、章节与生效条件。`
  },
  issue:{
    phenomenon:`
## 复现步骤

记录环境、版本、会议室和时段、前置数据与操作顺序；区分预设场景和实测。

## 实际结果

记录现象、频率和脱敏证据。

## 期望结果

引用应满足的规则，并说明用户和记录应观察到什么。

## 影响范围

说明受影响的功能、用户和数据，以及不受影响的范围。`,
    cause:`
## 根因假设或结论

描述触发条件和候选原因；未验证的判断标为假设。

## 证据

关联请求日志、代码位置或可复现实例，解释如何确认或排除原因。`,
    solution:`
## 修复方案与改动点

列出准备修改的模块、接口或数据，说明选择理由。

## 风险与回退

写明回归范围、失败信号和回退方案；不得为修复显示问题破坏占用规则。`,
    'test-steps':`
## 前置条件

记录环境、测试账号与预约数据；使用独立、可恢复的测试数据。

## 验证步骤与预期结果

按步对应操作和预期，区分页面展示、服务响应与持久记录。

## 回归范围

列出要复核的关联 AC 和既有用例。`,
    'delivery-report':`
## 实施过程

记录实施状态、版本、实际改动和负责人；未实施时注明。

## 发布与回滚

记录发布顺序、观察指标和触发回滚的条件。

## 验证结论

链接实测证据，标明未验证部分。`,
    'update-report':`
## 项目文档更新

注明要同步或已同步的规范及章节。

## 用例更新

记录新增或修改的用例编号与覆盖范围。

## 未同步项

列出仍待确认的变更及同步条件。`
  }
}

const issueExamples=[
  {
    code:'ISS-001',title:'高峰期热门会议室提交偶发超时',status:'analyzing',reqIds:['AR-001'],
    documents:{
      phenomenon:`
## 复现步骤（生产场景演练，未复现）

在具备预约服务和数据库的测试环境，准备当天空闲的海棠厅及多名员工；同步提交同厅同一时段，保留各请求的耗时和响应。

## 实际结果（假设）

个别请求超时，员工不知道是否提交成功，重试前需核对已有预约。没有采集到线上记录。

## 期望结果与影响范围

示例验收约定：在约定的测试负载下 2 秒内返回确认或冲突，目标时段仅产生一条已确认记录。关注热门会议室写入；不假定其他会议室也变慢。内存原型无数据库锁或请求超时，无法复现。`,
      cause:`
## 根因假设

同房间锁等待可能叠加；也可能是历史数据让冲突查询变慢，或耗时发生在事务外。

## 待补证据

按请求 ID 对照服务耗时、获取房间锁的等待时间、持锁时间和冲突查询的执行计划。用等量但不同房间的请求作对照；先定位耗时所在，再决定是否调整索引。`,
      solution:`
## 修复方案与改动点

首先补充事务耗时指标；若确认冲突查询拖长持锁时间，评估已确认预约的房间/开始时间部分索引，并把不依赖锁的工作移出事务。

## 风险与回退

保留锁内最终检查和写入，不能用锁外缓存判定成功。核对索引带来的写入成本；若优化后写入耗时或错误率上升，撤回查询改动，并评估回退新增索引。`,
      'test-steps':`
## 前置条件

有可观察事务的生产形态测试环境；每轮使用空闲时段。记录请求数、重复次数和数据规模。

## 验证步骤与预期结果

1. 两个独立会话同时提交同厅重叠时段：一条确认、一条冲突，最终只落一条记录。
2. 增加同厅并发，记录超时数和各响应耗时，核对示例目标；用不同会议室重复操作作为对照。
3. 回归 TC-002、TC-003、TC-004，确认仍拒绝重叠、允许相邻并保持房间隔离。`,
      'delivery-report':`
## 实施与发布状态

分析中，未实施、未发布。待复现后再确定查询优化是否必要；计划先在测试环境验证，然后评估灰度。

## 回滚与验证结论

以冲突判定回归、错误率和延迟为发布门槛。出现异常则停止发布并恢复原查询路径，不解除占用保护。尚无验证结论。`,
      'update-report':`
## 项目文档更新

确认根因后更新 ROOM 的「架构与数据库」中的实际索引或事务策略，在「演进与技术债」记录负载证据与关闭条件。

## 用例更新与未同步项

计划在 AR-001 下新增双会话并发用例，关联 AC-02；保留 TC-002 的顺序检查。用例编号与性能记录待服务具备验证条件后补齐。`
    }
  },
  {
    code:'ISS-002',title:'取消预约后日历未及时释放时段',status:'developing',reqIds:['SR-001'],
    documents:{
      phenomenon:`
## 复现步骤（生产场景演练，未复现）

在具备取消能力的测试环境，员工 A 预约海棠厅 09:00–10:00；员工 B 打开同一日期的日历。A 取消并收到确认后，B 刷新并提交同一时段。

## 实际结果（假设）

取消成功后，刷新仍显示原时段被占用。需分别确认日历展示和提交是否也被拒绝。

## 期望结果与影响范围

取消提交后，刷新应不再把被取消的记录视为占用，B 可以预约；其他时段和会议室不受影响。原型没有取消和日历，不能复现。`,
      cause:`
## 根因假设

可能是日历查询或缓存仍保留已取消的记录，也可能是取消没有成功写入，或提交校验错误地计入了取消记录。

## 待补证据

先查取消响应与提交后的权威状态，再对照日历响应和 B 的提交结果。只有权威状态已取消且读侧仍返回占用时，才验证刷新或缓存失效链路。`,
      solution:`
## 修复方案与改动点

若查明是读侧问题，日历仅展示已确认记录的占用信息；取消事务提交成功后，再刷新或失效相应房间和日期的占用缓存。若是写侧问题，则修复状态写入或查询过滤，避免通过刷新掩盖错误。

## 风险与回退

不得提前释放未提交的取消，或清除其他房间的占用。必要时暂时绕过陈旧缓存并读权威数据，评估查询压力。`,
      'test-steps':`
## 前置条件

准备两名员工、同日两间会议室和一条海棠厅已确认预约。

## 验证步骤与预期结果

1. 取消前，B 尝试重叠提交应被拒绝。
2. A 取消成功后，B 刷新应不再看到原预约占用；再次提交成功，查询只返回 B 的有效占用。
3. 模拟取消失败：时段仍被 A 占用。确认取消不改变另一会议室的预约，回归 TC-002、TC-004。`,
      'delivery-report':`
## 实施与发布状态

“开发中”为流程状态示例，方案尚未部署或验证。实际交付时应记录取消服务与日历的对应版本。

## 回滚与验证结论

若出现错误释放或刷新异常，停止发布并回退日历读路径；保留已提交的取消记录，核对权威状态后再开放流量。尚无验证结论。`,
      'update-report':`
## 项目文档更新

若生产验证通过，在 ROOM 的「功能与业务规则」说明取消提交后的可见性，在「架构与数据库」记录实际读写边界及刷新方式。

## 用例更新与未同步项

待取消需求纳管后新增取消成功释放、取消失败保留用例；AR-001 的单次提交用例仅回归，不扩大其范围。`
    }
  }
]

if(basename(process.argv[1]??'')==='demo.mjs') try { console.log(ensureDemo().root) } catch(e) { console.error(e.message);process.exitCode=1 }
