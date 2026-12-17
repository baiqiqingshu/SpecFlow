import {render as entities} from './entities.mjs'
import {render as cases} from './cases.mjs'
import {render as docs} from './docs.mjs'
import {render as issues} from './issues.mjs'
import {render as help} from './help.mjs'
import {render as bitfun} from './openbitfun.mjs'
import {render as skills} from './skills.mjs'
import {confirmDialog, dialogOpen} from './ui.mjs'

const $ = id => document.getElementById(id)
const view = $('view')
const pages = {home:'工作台',needs:'需求管理',issues:'问题单',projects:'项目管理',cases:'测试用例',skills:'技能工作流',templates:'模板管理',git:'版本仓库',settings:'本机设置',bitfun:'OpenBitFun 集成',help:'帮助'}
const groups = {home:'研发空间',skills:'工具',git:'工作区'}
// 导航图标按页面键对应
const icons = {home:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',needs:'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',issues:'M5 3v18M5 4h13l-3 4 3 4H5',projects:'M2 6V4h8l3 3h9v13H2z M2 10h20',cases:'M4 4h16v16H4z M8 12l3 3 6-7',skills:'M13 2L4 14h7l-1 8 10-13h-8z',templates:'M3 4h18v16H3z M3 10h18M10 10v10',git:'M6 3v13m0 0a3 3 0 1 0 .1 0M18 9a3 3 0 1 0-.1 0M18 9q0 6-12 7',settings:'M3 7h5m4 0h9M3 17h10m4 0h4M8 5h4v4H8zM13 15h4v4h-4z',bitfun:'M8 4a3 3 0 0 0-3 3v2a3 3 0 0 1-2 3 3 3 0 0 1 2 3v2a3 3 0 0 0 3 3M16 4a3 3 0 0 1 3 3v2a3 3 0 0 0 2 3 3 3 0 0 0-2 3v2a3 3 0 0 1-3 3',help:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 8v5M12 16.5v.5'}
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
let s, code, path, page = 'home', timer
function toast(message) {
  clearTimeout(timer)
  $('notice').textContent = message
  $('notice').hidden = false
  timer = setTimeout(()=> $('notice').hidden = true,4500)
}
let token = new URLSearchParams(location.search).get('token') || localStorage.getItem('specflow-token') || ''
if (new URLSearchParams(location.search).get('token')) localStorage.setItem('specflow-token',token)
async function api(action,data={}) {
  const headers = {'Content-Type':'application/json','X-SpecFlow':'1'}
  if (token) headers['x-specflow-token'] = token
  const res = await fetch('/api',{method:'POST',headers,body:JSON.stringify({action,data})})
  const body = await res.json()
  if (!res.ok || body.error) throw Error(body.error || `请求失败 ${res.status}`)
  return body.result
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const active = document.activeElement
    const field = document.createElement('textarea')
    field.className = 'copy-buffer'
    field.readOnly = true
    field.value = text
    field.setAttribute('aria-label','待复制内容')
    const host = active?.closest('dialog') || document.body
    host.append(field)
    field.focus({preventScroll:true})
    field.select()
    let copied = false
    try { copied = document.execCommand('copy') } catch {}
    if (!copied) {
      const dialog = document.createElement('dialog')
      dialog.setAttribute('aria-labelledby','copy-title')
      dialog.innerHTML = `<form method="dialog" class="stack"><h2 id="copy-title">请手动复制</h2><div class="muted">按 Ctrl+C 或 ⌘C，触屏设备可长按复制。</div><div class="row"><button type="button">全选</button><button class="primary">关闭</button></div></form>`
      field.className = ''
      field.rows = 8
      dialog.querySelector('.row').before(field)
      dialog.querySelector('button').onclick = ()=>{ field.focus(); field.select() }
      host.append(dialog)
      dialog.onclose = ()=>{ dialog.remove(); active?.focus({preventScroll:true}) }
      dialog.showModal()
      field.focus()
      field.select()
      return false
    }
    field.remove()
    active?.focus({preventScroll:true})
  }
  toast('已复制到剪贴板')
  return true
}
let guard, checkingGuard = false
function beforeLeave(event) {
  const g = guard?.({unloading:true})
  if (g === false || g?.then) {
    event.preventDefault()
    event.returnValue = true
  }
}
function setGuard(fn) {
  guard = fn
  if (guard) window.addEventListener('beforeunload',beforeLeave)
  else window.removeEventListener('beforeunload',beforeLeave)
}
const orderRank = new Map(['project','ir','sr','ar','group','case','run','issue','igroup'].map((t,i)=>[t,i]))
const docFront = /^\uFEFF?---\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/
let chain = Promise.resolve(), pending = 0, recovering = false, syncTimer, syncTries = 0, filesDirty = false
const dirtyCodes = new Map()
function enqueue(data) {
  pending++
  const p = chain.then(async ()=>{
    try {
      const res = await api('mutate',{...data,head:s.head})
      if (res?.head) s.head = res.head
      touched(data,res)
      return res
    } finally { pending-- }
  })
  chain = p.then(()=>{},()=>{})
  return p
}
function touched(data,res) {
  if (!res?.paths?.length) return
  s.stale = true
  const stamp = `${res.head.slice(0,7)} ${new Date().toISOString().slice(0,10)}`
  const what = `SpecFlow: ${data.op} ${res.items?.[0]?.code ?? ''}`.trim()
  s.log = [`${stamp} ${what}`,...(s.log || [])].slice(0,20)
  if (typeof s.unpushed === 'number') {
    s.unpushed++
    s.ahead = [`${res.head.slice(0,7)} ${what}`,...(s.ahead || [])].slice(0,10)
  }
  updateUnpushed()
}
function localDoc(old,path,text) {
  const now = new Date().toISOString()
  let head = old?.match(docFront)?.[0]
  if (!head) return `---\nspecflow: 1\npath: ${JSON.stringify(path)}\ncreatedBy: ${JSON.stringify(s.user)}\ncreatedAt: "${now}"\nupdatedBy: ${JSON.stringify(s.user)}\nupdatedAt: "${now}"\n---\n${text}`
  head = head.replace(/^updatedAt:.*$/m,`updatedAt: "${now}"`).replace(/^updatedBy:.*$/m,`updatedBy: ${JSON.stringify(s.user)}`)
  return head + text
}
function merge(data,res,items=true) {
  if (!res) return
  if (data.op === 'doc' && s.files) s.files[data.path] = localDoc(s.files[data.path],data.path,data.text)
  if (data.op === 'docDelete' && s.files) delete s.files[data.path]
  if (data.op === 'asset' && res.updatedRefs || data.op === 'upsert' && !data.item?.id && ['project','ar','issue'].includes(res.item?.type)) { filesDirty = true; syncTries = 0; scheduleSync() }
  if (!items) return
  if (data.op === 'delete') {
    const gone = new Set([data.code])
    const target = s.items.find(x=>x.code === data.code)
    if (target?.type === 'case') for (const x of s.items) if (x.type === 'run' && x.parent === data.code) gone.add(x.code)
    s.items = s.items.filter(x=>!gone.has(x.code))
  }
  const got = new Map((res.items || []).map(x=>[x.code,x]))
  if (!got.size) return
  const known = new Set()
  s.items = s.items.map(x=>{
    const g = got.get(x.code)
    if (!g) return x
    known.add(x.code)
    return dirtyCodes.get(x.code) ? {...x,id:g.id,path:g.path,createdAt:g.createdAt,createdBy:g.createdBy,updatedAt:g.updatedAt,updatedBy:g.updatedBy} : g
  })
  const fresh = [...got.values()].filter(x=>!known.has(x.code))
  if (fresh.length) s.items = [...s.items,...fresh].sort((a,b)=>(orderRank.get(a.type)-orderRank.get(b.type)) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
function scheduleSync() {
  clearTimeout(syncTimer)
  syncTimer = setTimeout(syncMeta,300)
}
async function syncMeta() {
  if (pending || dialogOpen()) return scheduleSync()
  const mine = s
  try {
    const n = await api('state')
    if (s !== mine) return
    if (dialogOpen()) return scheduleSync()
    if (pending || n.head !== s.head) { if (++syncTries < 4) scheduleSync(); return }
    for (const k of ['log','diff','dirty','unpushed','unpushedAll','ahead','branches','serverStale']) s[k] = n[k]
    if (filesDirty) s.files = n.files
    s.stale = false
    updateUnpushed()
    updateServerStale()
    const busy = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName) || view.querySelector('.sd-st,.is-editing')
    if (!busy && (page === 'git' || filesDirty && ['templates','needs','projects','issues'].includes(page))) render()
    filesDirty = false
  } catch {}
}
function optimistic(data) {
  if (data.op !== 'upsert' || data.uploads?.length || !data.item?.id) return null
  const old = s.items.find(x=>x.id === data.item.id)
  if (!old) return null
  const next = {...old,...data.item}
  if (next.type === 'case') next.attachments = old.attachments
  s.items = s.items.map(x=>x === old ? next : x)
  return ()=>{ s.items = s.items.map(x=>x.code === old.code ? old : x) }
}
async function recover() {
  if (recovering) return
  recovering = true
  try { await chain; await refresh() } catch {} finally { recovering = false }
}
async function refresh(source) {
  await chain
  const next = await api('state')
  if (source && !source.isConnected) return
  if (s?.root !== next.root) code = path = undefined
  s = next
  if (!s.root && page !== 'settings') page = 'git'
  render()
}
function allow(retry) {
  if (checkingGuard) return false
  const g = guard?.()
  if (g?.then) {
    const source = view.firstChild
    checkingGuard = true
    g.then(ok => {
      checkingGuard = false
      if (ok !== false && source === view.firstChild) retry()
    }, err => {
      checkingGuard = false
      toast(err.message)
    })
    return false
  }
  return g !== false
}
async function reload() {
  if ($('refresh').disabled || !allow(reload)) return
  $('refresh').disabled = true
  view.inert = true
  try { await refresh() } catch(e) {
    if (!s) view.textContent = `无法加载工作区：${e.message}。请检查服务后刷新。`
    toast(e.message)
  } finally {
    $('refresh').disabled = view.inert = false
  }
}
// 兼容入口：原「文档中心」「项目知识」已合并到所属对象页面（project → 项目管理，issue → 问题单，IR/SR/AR → 需求管理）。
// 先按编号找对象；没有编号（或编号不是这些对象）时按文档路径找所属对象（目录前缀最长者）；都找不到去需求管理。
function docHome(selected,file) {
  const kinds = ['project','ir','sr','ar','issue'], items = s.items || []
  const home = x => x.type === 'project' ? 'projects' : x.type === 'issue' ? 'issues' : 'needs'
  let item = items.find(x => x.code === selected && kinds.includes(x.type))
  if (!item && file) item = items.filter(x => kinds.includes(x.type) && x.path && file.startsWith(x.path.slice(0,x.path.lastIndexOf('/')+1)))
    .sort((a,b) => b.path.length-a.path.length)[0]
  return item ? [home(item),item.code] : ['needs',undefined]
}
function go(next,selected=code,file) {
  if (next === 'docs' || next === 'knowledge') [next,selected] = docHome(selected,file)
  if (!Object.hasOwn(pages,next)) next = 'home'
  if (view.inert || !allow(()=>go(next,selected,file))) return false
  page = !s.root && next !== 'settings' ? 'git' : next
  code = selected
  path = file
  render()
  if (page === 'git' && s.stale) { syncTries = 0; syncMeta() }
  window.scrollTo(0,0)
  const target = view.querySelector('.en-layout>.en-main,.en-layout>.en-stack') || view
  target.tabIndex = -1
  target.focus({preventScroll:true})
  if (target !== view) target.firstElementChild.scrollIntoView({block:'nearest'})
  return true
}
function render() {
  if (!Object.hasOwn(pages,page)) page = 'home'
  document.title = `${pages[page]} · SpecFlow`
  $('title').textContent = pages[page]
  $('nav').innerHTML = Object.entries(pages).map(([key,label],i)=>`${groups[key]?`<small>${groups[key]}</small>`:''}<button title="${label}" aria-label="${label}" data-page="${key}" ${key===page?'aria-current="page"':''} ${!s.root && !['git','settings'].includes(key)?'disabled':''}><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg><span>${label}</span></button>`).join('')
  const user = s.user || '本地工作区', repo = s.root || '尚未连接仓库'
  $('identity').title = user + ' · ' + repo
  $('identity').innerHTML = `<span aria-hidden="true">${esc([...user][0])}</span><div><b>${esc(user)}</b><small>${esc(repo)}</small></div>`
  $('branch').hidden = false
  $('branch').dataset.state = !s.root ? 'offline' : s.dirty ? 'dirty' : s.writable ? 'writable' : 'readonly'
  $('branch').querySelector('span').textContent = s.root ? `${s.branch || '未检出'} · ${s.dirty?'有改动':s.writable?'可写':'只读'}` : '连接仓库'
  $('branch').title = `Git 仓库：${$('branch').textContent.trim()}`
  updateUnpushed()
  updateServerStale()
  updateSyncMaster()
  const current = $('nav').querySelector('[aria-current]')
  if ($('nav').scrollWidth > $('nav').clientWidth) current?.scrollIntoView({block:'nearest',inline:'nearest'})
  const el = document.createElement('div')
  const repaint = opts => { if (opts?.render !== false && el.isConnected && view.firstChild === el) render() }
  const save = async (data,opts) => {
    if (!s.writable) throw Error('工作区只读或已变化，请刷新后重试')
    const undo = optimistic(data)
    if (undo) {
      const code = data.item.code
      dirtyCodes.set(code,(dirtyCodes.get(code) || 0)+1)
      repaint(opts)
      enqueue(data).then(res=>merge(data,res),err=>{ undo(); toast(`${err.message}，已还原`); recover() })
        .finally(()=>{ const n = dirtyCodes.get(code)-1; if (n) dirtyCodes.set(code,n); else dirtyCodes.delete(code) })
      return
    }
    const res = await enqueue(data)
    merge(data,res)
    repaint(opts)
    return res
  }
  const mutate = async data => {
    if (!s.writable) throw Error('工作区只读或已变化，请刷新后重试')
    const res = await enqueue(data)
    merge(data,res,false)
    return res
  }
  const ctx = {s,page,code,path,go,api,save,mutate,copy,esc,toast,setGuard(fn) { if (el.isConnected) setGuard(fn) }}
  setGuard(null)
  view.replaceChildren(el)
  if (['home','projects','needs'].includes(page)) entities(el,ctx)
  else if (page==='issues') issues(el,ctx)
  else if (page==='cases') cases(el,ctx)
  else if (page==='git') git(el)
  else if (page==='settings') settings(el,save)
  else if (page==='skills') skills(el,ctx)
  else if (page==='bitfun') bitfun(el,ctx)
  else if (page==='help') help(el,ctx)
  else if (page==='templates') docs(el,ctx)
}
function updateUnpushed() {
  let badge = $('unpushed')
  const show = s.root && (s.unpushed > 0 || s.unpushedAll)
  if (!show) {
    badge?.remove()
    closeAhead()
    return
  }
  if (!badge) {
    badge = document.createElement('button')
    badge.id = 'unpushed'
    badge.type = 'button'
    $('branch').after(badge)
    badge.onclick = toggleAhead
  }
  badge.textContent = `↑${s.unpushed > 0 ? s.unpushed + ' ' : ''}未推送`
  badge.title = s.unpushedAll ? '当前分支从未推送到远程，点击查看' : `${s.unpushed} 个本地提交尚未推送到远程，点击查看`
}
// 源码态下后台模块只在启动时加载：后台代码在启动后被更新（state.serverStale）时提示重启，避免“新页面 + 旧后台”的诡异错误
function updateServerStale() {
  let badge = $('server-stale')
  if (!s?.serverStale) return badge?.remove()
  if (badge) return
  badge = document.createElement('button')
  badge.id = 'server-stale'
  badge.type = 'button'
  badge.textContent = '后台代码已更新，请重启服务'
  badge.title = '页面已是新代码，后台服务仍在运行旧代码，保存可能失败。请在启动服务的窗口按 Ctrl+C 停止后重新启动（start.cmd 或 npm start），再刷新页面。'
  badge.onclick = () => toast('页面已是新代码，后台仍是旧代码：请停止并重新启动 SpecFlow 服务后刷新页面')
  $('refresh').before(badge)
}
function updateSyncMaster() {
  let btn = $('sync-master')
  if (!btn) {
    btn = document.createElement('button')
    btn.id = 'sync-master'
    btn.type = 'button'
    btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.6-6.3M21 4v5h-5"/></svg><span>同步</span>`
    $('branch').after(btn)
    btn.onclick = syncMaster
  }
  const ok = !!(s.root && s.writable && !s.dirty)
  btn.disabled = !ok
  btn.title = !s.root ? '请先连接仓库'
    : s.dirty ? '工作区有未提交变更'
    : !s.writable ? '请先切换到可写个人分支'
    : '同步 master 并合并到当前分支'
}
async function syncMaster() {
  const btn = $('sync-master')
  if (!(await confirmDialog({title:'同步当前分支？', message:'将 master 合并到当前分支。', confirmLabel:'同步并合并'})) || !btn?.isConnected || btn.disabled) return
  btn.disabled = true
  btn.querySelector('span').textContent = '同步中…'
  try {
    await api('sync',{})
    toast('同步完成')
    await reload()
  } catch(e) {
    toast(e.message)
    btn.querySelector('span').textContent = '同步'
    updateSyncMaster()
  }
}
function closeAhead() {
  $('ahead-panel')?.remove()
  document.removeEventListener('pointerdown',outsideAhead)
}
function outsideAhead(e) {
  if (!dialogOpen() && !e.target.closest('#ahead-panel,#unpushed')) closeAhead()
}
function toggleAhead() {
  if ($('ahead-panel')) { closeAhead(); return }
  const panel = document.createElement('div')
  panel.id = 'ahead-panel'
  panel.setAttribute('role','dialog')
  panel.setAttribute('aria-label','未推送提交')
  const list = (s.ahead || []).map(line=>`<li>${esc(line)}</li>`).join('') || '<li class="muted">暂无提交摘要</li>'
  panel.innerHTML = `<h3>${s.unpushedAll ? '分支尚未推送过' : `${s.unpushed} 个提交待推送`}</h3><ul>${list}</ul>
    <div class="row"><button id="push-now" class="primary">推送到 origin</button><button id="ahead-close">关闭</button></div>`
  document.body.append(panel)
  $('ahead-close').onclick = closeAhead
  $('push-now').onclick = async ()=>{
    const btn = $('push-now')
    if (!(await confirmDialog({title:'推送当前分支？', message:`将 ${s.branch} 推送到 origin。`, confirmLabel:'推送分支'})) || !btn.isConnected) return
    btn.disabled = true
    try {
      await api('push',{})
      toast('已推送')
      closeAhead()
      await reload()
    } catch(e) {
      btn.disabled = false
      toast(e.message)
    }
  }
  document.addEventListener('pointerdown',outsideAhead)
  $('push-now').focus({preventScroll:true})
}
document.addEventListener('keydown',e=>{ if (e.key==='Escape' && !dialogOpen()) closeAhead() })
// 全局复制：任意 [data-copy-text]（web/ui.mjs copyIcon/codeTitle）点击即复制，捕获阶段拦截，不触发所在行的点击/双击
for (const type of ['click','dblclick']) document.addEventListener(type,e=>{
  const c = e.target.closest?.('[data-copy-text]')
  if (!c) return
  e.preventDefault()
  e.stopPropagation()
  if (type === 'click') copy(c.dataset.copyText)
},true)
$('nav').onclick = e => { const btn=e.target.closest('button'); if(btn) go(btn.dataset.page) }
$('branch').onclick = ()=>go('git')
$('refresh').onclick = reload
$('rail-toggle').onclick = () => {
  const compact = document.body.classList.toggle('compact')
  const toggle = $('rail-toggle')
  toggle.setAttribute('aria-expanded',String(!compact))
  toggle.title = compact ? '展开侧栏' : '收起侧栏'
  toggle.setAttribute('aria-label',toggle.title)
}

function submit(form,fn,{lockImmediately = true} = {}) {
  let submitting = false
  form.onsubmit = async e => {
    e.preventDefault()
    if (submitting) return
    const data = Object.fromEntries(new FormData(form))
    const lock = () => { form.inert = true }
    submitting = true
    if (lockImmediately) lock()
    try { await fn(data,e.submitter?.value,lock) }
    catch(err) { toast(err.message) }
    finally { submitting = form.inert = false }
  }
}
function intro(title,detail) {
  return `<div class="intro"><h2>${title}</h2><div class="muted">${detail}</div></div>`
}
function onboarding() {
  return `<section class="card setup">
    <div><h2>接入内网项目</h2><ol>
      <li>已有规格仓，填本机路径和用户标识后打开。</li>
      <li>只有内网 Git 地址，选空目录克隆；新团队可直接初始化空目录。</li>
      <li>创建个人分支，再新建项目、拆分需求并关联用例。保存会提交到本地，推送需手动操作。</li>
    </ol></div>
    <div class="stack"><h2>先体验会议室预约示例</h2>
      <div class="muted">仅在无配置时运行：<code>.local/git.json</code> 和 <code>.local/demo-repo</code> 均须不存在。请在应用目录 <code>${esc(s.appRoot)}</code> 打开 PowerShell，按版本运行一条命令，完成后点击「刷新」。</div>
      <div class="demo-command"><span>发行包</span><code>$env:Path = "$PWD\\runtime\\git\\cmd;$env:Path"; .\\runtime\\node.exe demo.mjs</code><button type="button" aria-label="复制发行包示例命令">复制</button></div>
      <div class="demo-command"><span>源码版</span><code>node demo.mjs</code><button type="button" aria-label="复制源码版示例命令">复制</button></div>
    </div></section>`
}
const option = (value,label=value,selected=false) => `<option value="${esc(value)}" ${selected?'selected':''}>${esc(label)}</option>`
const pre = text => `<pre class="output">${esc(text)}</pre>`
function git(el) {
  const locked = s.dirty || !s.head ? 'disabled' : ''
  const prefix = `users/${s.user}/`
  el.innerHTML = `<div class="stack">${!s.root ? onboarding() : intro('规格仓库',s.dirty?'工作区有未提交变更，请先在本地处理，再刷新。':!s.head?'仓库暂无提交，请先在本地创建首个提交。':!s.writable?'当前分支只读，请创建或切换到自己的个人分支。':'个人分支可写，保存内容时会自动提交到本地。')}
    ${s.root?`<section class="card stack"><div class="toolbar"><h2>${esc(s.branch)}</h2><span class="badge">${s.writable?'可写':'只读'}</span></div>
      <div>${esc(s.root)}<div class="muted">远程仓库 · ${esc(s.remote || '未配置')}　当前提交 · ${esc(s.head?.slice(0,10) || '无')}</div></div>
      <div class="grid"><form class="stack"><label>本地分支<select name="branch">${s.branches.map(b=>option(b,b,b===s.branch)).join('')}</select></label><button value="switch" ${locked}>切换分支</button></form>
      <form class="stack"><label>个人分支 · ${esc(prefix)}<input name="topic" required placeholder="输入主题，如 planning"></label><button value="create" class="primary" ${locked}>创建并切换</button></form></div>
      <form class="row"><button value="sync" ${s.writable?'':'disabled'}>同步并合并</button><button value="push" ${s.writable&&s.remote?'':'disabled'}>推送到远程仓库</button>${s.writable&&!s.items.length?'<button type="button" id="first" class="primary">前往创建项目</button>':''}</form>
    </section>`:''}
    <details class="card" ${s.root?'':'open'}><summary>${s.root?'连接其他仓库 / 更新身份':'仓库与身份'}</summary>
      <form class="stack"><div class="grid"><label>本地仓库目录<input required name="root" value="${esc(s.root)}" placeholder="本地绝对路径"></label><label>用户标识<input name="user" required value="${esc(s.user)}" placeholder="如 chen"></label>
      <label>远程地址（克隆必填，初始化可选）<input name="url" placeholder="https://… 或 SSH 地址"></label></div>
      <div class="row"><button class="primary" value="open">打开已有仓库</button><button value="init">初始化空目录</button><button value="clone">克隆 master</button></div></form>
    </details>
    ${s.root?`<div class="grid"><section class="card"><h2>最近提交</h2>${pre(s.log.join('\n')||'暂无提交')}</section><section class="card"><h2>变更概览</h2>${pre(s.diff||'暂无差异')}</section></div>`:''}</div>`
  for (const button of el.querySelectorAll('.demo-command button')) button.onclick=()=>copy(button.previousElementSibling.textContent)
  if ($('first')) $('first').onclick=()=>go('projects')
  const labels = {open:'打开仓库并设置身份',init:'初始化仓库并创建首次提交',clone:'克隆仓库',switch:'切换分支',create:'创建并切换到个人分支',sync:'同步并合并到当前分支',push:'推送当前分支到 origin'}
  for (const form of el.querySelectorAll('form')) submit(form,async (data,action,lock)=>{
    if (action==='create') data = {branch:prefix+data.topic.trim()}
    if (action==='clone' && !data.url.trim()) throw Error('请填写远程地址')
    if (action==='open') delete data.url
    if (!data.root) data.head=s.head
    const message = [data.root || s.root, data.user || data.branch || s.branch, data.url].filter(Boolean).join('\n')
    if (!(await confirmDialog({title:`${labels[action]}？`, message, confirmLabel:labels[action]})) || !el.isConnected) return
    lock()
    try { await api(action,data) } finally { if(!data.root && el.isConnected) await reload() }
    if (data.root && el.isConnected) await refresh(el)
    toast('Git 操作完成')
  }, {lockImmediately:false})
}
function settings(el,save) {
  el.innerHTML = `<div class="grid preferences">
    <form class="card stack" id="roots"><h2>仓库搜索目录</h2><div class="muted">仅保存在本机，用于匹配项目的代码仓和配置仓。</div>
    <label>本地绝对路径，每行一个<textarea name="roots" rows="6" placeholder="例如 D:\\WorkProject">${esc(s.roots.join('\n'))}</textarea></label><div class="row"><button class="primary">保存目录</button><span class="muted">清空后保存可停止匹配</span></div></form>
    <form class="card stack" id="prompt"><h2>个人提示词</h2><div class="muted">仅新增，不列出历史内容。${s.writable?'保存将提交到个人分支。':'请先切换到可写个人分支。'}</div>
    <fieldset class="stack" ${s.writable?'':'disabled'}><label>名称<input required name="name"></label><label>内容<textarea required name="text" rows="4"></textarea></label><div><button class="primary">保存提示词</button></div></fieldset></form></div>`
  const rootsField = $('roots').elements.roots
  const prompt = $('prompt')
  const dirty = field => field.value !== field.defaultValue
  el.oninput = ()=>setGuard(dirty(rootsField) || [...prompt.querySelectorAll('input,textarea')].some(dirty)
    ? ({unloading = false} = {}) => unloading ? false
      : confirmDialog({title:'放弃未保存的设置？', confirmLabel:'放弃修改', cancelLabel:'继续编辑', danger:true})
        .then(ok => { if (ok && el.isConnected) setGuard(null); return ok })
    : null)
  submit($('roots'),async ({roots})=>{
    const paths = roots.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
    const saved = await api('roots',{roots:paths})
    if (!el.isConnected) return
    s.roots = saved
    rootsField.defaultValue = rootsField.value = saved.join('\n')
    el.oninput()
    toast('搜索目录已保存')
  })
  submit(prompt,async data=>{
    if (dirty(rootsField)) throw Error('请先保存修改过的搜索目录')
    await save({op:'prompt',...data})
    toast('已保存个人提示词')
  })
}
export function buildCommand(w, key, s, context) {
  const root = s.appRoot.replaceAll('\\','/').replace(/\/+$/,'')
  const inputs = [].concat(w.inputs || []).join('、')
  const skill = /\/app$/.test(root) ? `${root.slice(0,-4)}/skills/sf/SKILL.md` : `${root}/.agents/skills/sf/SKILL.md`
  const lines = [`/sf ${w.id} ${key}`,`读取 Skill：优先使用已安装的 sf 技能，未安装则读取 ${skill}`,
    `执行 CLI 前，请在应用目录（${s.appRoot}）打开终端，使用系统已安装的 Node 20+ 与 Git。`,
    '在同一终端执行 CLI：node ./cli.mjs list',
    `规格仓：${s.root} · 分支：${s.branch}`,`输入：${inputs||'无'}；产出：${w.output||'无'}`,
    `已有项目、AR 或问题单请运行 node ./cli.mjs context '${key.replaceAll("'","''")}'`]
  if (context) {
    const list = [
      ...['indexes','rules','templates','documents'].flatMap(k=>context[k].map(f=>f.path)),
      ...context.requirements.map(a=>`${a.code} ${a.title} · 未覆盖 AC：${a.uncovered.join('、')||'无'}`),
      ...context.projects.flatMap(p=>p.repositories.map(r=>`${p.code}/${r.id} · ${r.root||r.state} · ${r.base} → ${r.branch}`))
    ]
    lines.push('上下文清单：项目索引、业务规则、模板、AR 文档、验收覆盖与关联仓库。',...list.map(x=>`- ${x}`))
  }
  lines.push('先核对仓库与分支，未经授权不推送、不部署。')
  return lines.join('\n')
}
// 左侧导航栏宽度拖动（追加式增强，双击手柄恢复默认）
;(() => {
  const KEY = 'specflow-rail-w', MIN = 160, MAX = 400
  const saved = +localStorage.getItem(KEY)
  if (saved) document.documentElement.style.setProperty('--rail-w', Math.min(MAX, Math.max(MIN, saved)) + 'px')
  const grip = document.createElement('div')
  grip.id = 'rail-grip'
  grip.title = '拖动调整侧栏宽度，双击恢复默认'
  grip.setAttribute('role', 'separator')
  grip.setAttribute('aria-orientation', 'vertical')
  grip.setAttribute('aria-label', '调整侧栏宽度')
  document.body.append(grip)
  const clamp = width => Math.min(MAX, Math.max(MIN, width))
  grip.addEventListener('pointerdown', event => {
    event.preventDefault()
    grip.setPointerCapture(event.pointerId)
    grip.dataset.active = '1'
    const move = e => {
      const width = clamp(Math.round(e.clientX))
      document.documentElement.style.setProperty('--rail-w', width + 'px')
      localStorage.setItem(KEY, String(width))
    }
    const up = () => {
      delete grip.dataset.active
      grip.removeEventListener('pointermove', move)
      grip.removeEventListener('pointerup', up)
      grip.removeEventListener('pointercancel', up)
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', up)
    grip.addEventListener('pointercancel', up)
  })
  grip.addEventListener('dblclick', () => {
    localStorage.removeItem(KEY)
    document.documentElement.style.removeProperty('--rail-w')
  })
})()

reload()
