import {execFileSync} from 'node:child_process'
import {cpSync,lstatSync,mkdirSync,rmSync} from 'node:fs'
import {basename,join,resolve} from 'node:path'
import {dispatch} from './core/dispatch.mjs'
import {config,dataDir,homeDir} from './core/config.mjs'

const branch='users/demo/booking'
const stat=path=>lstatSync(path,{throwIfNoEntry:false})

export function ensureDemo(dir=dataDir()){
  const root=resolve(dir,'demo-repo'),code=resolve(dir,'demo-code'),seed=join(homeDir(),'demo','code'),spec=join(homeDir(),'demo','spec')
  if(!stat(code) && stat(seed)) cpSync(seed,code,{recursive:true})
  if(stat(root)) return {root,branch,created:false}
  mkdirSync(root,{recursive:true})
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
  const project=add({type:'project',code:'ROOM',title:'园区会议室预约平台'})
  const ir=add({type:'ir',code:'IR-001',title:'员工能在会前锁定空闲会议室，避免多人抢占'})
  const sr=add({type:'sr',code:'SR-001',parent:ir.code,title:'按会议室和时间段检查预约冲突'})
  const ar=add({type:'ar',code:'AR-001',status:'analyzing',parent:sr.code,projectIds:[project.code],title:'提交预约时拦截重叠时段，允许相邻场次',ac:[
    {code:'AC-01',title:'空闲时段提交成功，日历新增一条已确认预约'},
    {code:'AC-02',title:'同一会议室的预约重叠时提示时段冲突，原记录不变'},
    {code:'AC-03',title:'上一场结束时间等于下一场开始时间时允许预约'}
  ]})
  const cases=[
    {code:'TC-001',title:'预约空闲会议室',acIds:['AC-01'],steps:'选择明天全天空闲的海棠厅，提交 09:00 至 10:00 的预约。',expected:'显示预约成功，刷新日历后该时段仅有一条已确认记录。'},
    {code:'TC-002',parentCase:'TC-001',title:'拒绝部分重叠的预约',acIds:['AC-02'],steps:'保留 TC-001 的预约，另一名员工提交同日海棠厅 09:30 至 10:30 的预约。',expected:'提示“时段冲突”，海棠厅仍只有原预约。'},
    {code:'TC-003',parentCase:'TC-001',title:'允许前后场无缝衔接',acIds:['AC-03'],steps:'保留 TC-001 的预约，提交同日海棠厅 10:00 至 11:00 的预约。',expected:'提交成功，日历分别显示两场相邻的预约。'}
  ]
  for(const item of cases) add({type:'case',parent:ar.code,module:'会议室预约',...item})

  function documents(owner,entries){
    const dir=owner.path.slice(0,owner.path.lastIndexOf('/'))+(owner.type==='project'?'/spec':'')
    for(const [name,title,body] of entries) save({op:'doc',path:`${dir}/${name}.md`,text:`# ${title}\n\n${body}\n`})
  }
  documents(project,[
    ['index',project.title,`员工从日历选择会议室和时段。提交后以服务端确认结果为准，防止两人同时预订同一场地。\n\n## 项目规则\n\n园区统一使用北京时间，精确到分钟。开始时间必须早于结束时间，区间含开始、不含结束。`],
    ['architecture','架构与数据库',`## 预约链路\n\n日历页 → 预约服务 → 预约库。服务端按会议室串行处理冲突检查与写入，提交成功后刷新日历。\n\n## 数据库设计\n\n预约表 booking 以 id 为主键，记录会议室编号、员工编号、起止时间和预约状态。按会议室编号、状态、开始时间建立联合索引，用于查询可能冲突的已确认预约。`],
    ['features','功能与业务规则',`## 员工预约\n\n选择日期和会议室，填写起止时间后提交。发生冲突时保留表单，方便改选时段。\n\n## 业务规则\n\n仅同一会议室的已确认预约占用时段。取消后释放时段，不影响其他会议室。\n\n## 示例\n\n海棠厅已有 09:00 至 10:00 的预约时，09:30 开始的场次会冲突，10:00 开始的场次可以接续。\n\n## 验收用例\n\n`+cases.map(c=>`- ${c.code} ${c.title}（${c.acIds.join('、')}${c.parentCase?`，上级：${c.parentCase}`:''}）`).join('\n')],
    ['evolution','演进与技术债',`## 演进记录\n\n首期只支持单次预约。引入周期预约前，需先确定部分日期冲突时是否整批拒绝。\n\n## 技术债清单\n\n热门会议室的提交请求可能排队，需记录锁等待时间并评估高峰期延迟。`]
  ])
  documents(ar,[
    ['requirement',ar.title,`来源：${ir.code} → ${sr.code} → ${ar.code}\n\n## 验收标准\n\n`+ar.ac.map(a=>`- ${a.code} ${a.title}`).join('\n')],
    ['design','冲突判定方案','在事务中锁定会议室，查询已确认预约。若新开始时间早于原结束时间，且新结束时间晚于原开始时间，则返回冲突；否则写入并提交。'],
    ['delivery','交付说明','## 验证结果\n\n准备两个员工账号和一间空闲的海棠厅。先执行 TC-001，再分别以其结果为起点执行 TC-002 和 TC-003，核对提示与日历记录。\n\n## 规范变更\n\n将“同一时段不可重复预约”明确为“同一会议室的已确认预约不得重叠”，允许边界相接。']
  ])
  const igroup=add({type:'igroup',code:'IG-ROOM',title:'会议室平台问题'})
  const igroupSub=add({type:'igroup',code:'IG-URGENT',title:'紧急修复',parent:igroup.code})
  const issue=add({type:'issue',code:'ISS-001',title:'高峰期热门会议室提交偶发超时',status:'analyzing',projectIds:[project.code],group:igroupSub.code})
  add({type:'issue',code:'ISS-002',title:'取消预约后日历未及时释放时段',status:'developing',projectIds:[project.code],group:igroup.code})
  documents(issue,[
    ['phenomenon','问题现象','## 复现步骤\n\n高峰期多名员工同时提交热门会议室的预约。\n\n## 实际结果\n\n偶发提交超时。\n\n## 期望结果\n\n提交在 2 秒内返回成功或冲突提示。\n\n## 影响范围\n\n热门会议室的高峰期提交。'],
    ['cause','问题原因','事务持锁期间执行了较慢的冲突查询，高峰期锁等待叠加导致超时（待用锁等待时间日志验证）。'],
    ['solution','处理方案','复现高峰并发提交，记录锁等待时间；在冲突检查前增加快速占用索引查询，缩短事务持锁时间。'],
    ['test-steps','测试步骤','两名员工同时提交同一会议室重叠时段，仅一人成功，另一人收到冲突提示，且均不超时。'],
    ['delivery-report','交付实施报告','待修复后填写：实施过程、发布与回滚、验证结论。'],
    ['update-report','项目文档与用例更新报告','计划在演进与技术债中关闭对应条目，并新增并发提交用例。']
  ])
  console.log(`已选中示例仓库：${root}\n个人分支：${branch}\n${project.title}：${ir.code} → ${sr.code} → ${ar.code}，共 ${cases.length} 条用例，${2} 条问题单示例`)
}

if(basename(process.argv[1]??'')==='demo.mjs') try { console.log(ensureDemo().root) } catch(e) { console.error(e.message);process.exitCode=1 }
