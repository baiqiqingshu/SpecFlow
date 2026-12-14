import {render as entities} from './entities.mjs'
import {render as cases} from './cases.mjs'
import {render as docs} from './docs.mjs'
import {render as issues} from './issues.mjs'
import {render as help} from './help.mjs'

const $ = id => document.getElementById(id)
const view = $('view')
const pages = {home:'工作台',skills:'技能工作流',docs:'文档中心',knowledge:'项目知识',templates:'模板管理',needs:'需求管理',issues:'问题单',projects:'项目管理',cases:'测试用例',git:'版本仓库',settings:'本机设置',help:'帮助'}
const groups = {home:'研发空间',needs:'需求与测试',git:'工作区'}
const icons = ['M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z','M13 2L4 14h7l-1 8 10-13h-8z','M5 2h9l5 5v15H5z M14 2v6h5M9 12h6M9 16h6','M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14','M3 4h18v16H3z M3 10h18M10 10v10','M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1','M5 3v18M5 4h13l-3 4 3 4H5','M2 6V4h8l3 3h9v13H2z M2 10h20','M4 4h16v16H4z M8 12l3 3 6-7','M6 3v13m0 0a3 3 0 1 0 .1 0M18 9a3 3 0 1 0-.1 0M18 9q0 6-12 7','M3 7h5m4 0h9M3 17h10m4 0h4M8 5h4v4H8zM13 15h4v4h-4z','M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 8v5M12 16.5v.5']
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
let s, code, path, page = 'home', timer, workflow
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
let guard
function beforeLeave(event) {
  if (guard?.() === false) {
    event.preventDefault()
    event.returnValue = true
  }
}
function setGuard(fn) {
  guard = fn
  if (guard) window.addEventListener('beforeunload',beforeLeave)
  else window.removeEventListener('beforeunload',beforeLeave)
}
async function refresh(source) {
  const next = await api('state')
  if (source && !source.isConnected) return
  if (s?.root !== next.root) code = path = undefined
  s = next
  if (!s.root && page !== 'settings') page = 'git'
  render()
}
async function reload() {
  if ($('refresh').disabled || guard?.() === false) return
  $('refresh').disabled = true
  view.inert = true
  try { await refresh() } catch(e) {
    if (!s) view.textContent = `无法加载工作区：${e.message}。请检查服务后刷新。`
    toast(e.message)
  } finally {
    $('refresh').disabled = view.inert = false
  }
}
function go(next,selected=code,file) {
  if (view.inert || guard?.() === false) return false
  page = !s.root && next !== 'settings' ? 'git' : next
  code = selected
  path = file
  render()
  window.scrollTo(0,0)
  const target = view.querySelector('.en-layout>.en-stack') || view
  target.tabIndex = -1
  target.focus({preventScroll:true})
  if (target !== view) target.firstElementChild.scrollIntoView({block:'nearest'})
  return true
}
function render() {
  document.title = `${pages[page]} · SpecFlow`
  $('title').textContent = pages[page]
  $('nav').innerHTML = Object.entries(pages).map(([key,label],i)=>`${groups[key]?`<small>${groups[key]}</small>`:''}<button title="${label}" aria-label="${label}" data-page="${key}" ${key===page?'aria-current="page"':''} ${!s.root && !['git','settings'].includes(key)?'disabled':''}><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[i]}"/></svg><span>${label}</span></button>`).join('')
  const user = s.user || '本地工作区', repo = s.root || '尚未连接仓库'
  $('identity').title = user + ' · ' + repo
  $('identity').innerHTML = `<span aria-hidden="true">${esc([...user][0])}</span><div><b>${esc(user)}</b><small>${esc(repo)}</small></div>`
  $('branch').hidden = false
  $('branch').dataset.state = !s.root ? 'offline' : s.dirty ? 'dirty' : s.writable ? 'writable' : 'readonly'
  $('branch').querySelector('span').textContent = s.root ? `${s.branch || '未检出'} · ${s.dirty?'有改动':s.writable?'可写':'只读'}` : '连接仓库'
  $('branch').title = `Git 仓库：${$('branch').textContent.trim()}`
  updateUnpushed()
  updateSyncMaster()
  const current = $('nav').querySelector('[aria-current]')
  if ($('nav').scrollWidth > $('nav').clientWidth) current?.scrollIntoView({block:'nearest',inline:'nearest'})
  const snapshot = s
  const el = document.createElement('div')
  const save = async data => {
    if (!snapshot.writable || snapshot !== s || !el.isConnected) throw Error('工作区只读或已变化，请刷新后重试')
    await api('mutate',{...data,head:snapshot.head})
    if (el.isConnected) await refresh(el)
  }
  const ctx = {s,page,code,path,go,api,save,copy,esc,toast,setGuard(fn) { if (el.isConnected) setGuard(fn) }}
  setGuard(null)
  view.replaceChildren(el)
  if (['home','projects','needs'].includes(page)) entities(el,ctx)
  else if (page==='issues') issues(el,ctx)
  else if (page==='cases') cases(el,ctx)
  else if (page==='git') git(el)
  else if (page==='settings') settings(el,save)
  else if (page==='skills') skills(el)
  else if (page==='help') help(el,ctx)
  else docs(el,ctx)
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
  if (!confirm('确认同步并合并 master 到当前分支？')) return
  const btn = $('sync-master')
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
  if (!e.target.closest('#ahead-panel,#unpushed')) closeAhead()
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
    if (!confirm(`确认推送当前分支 ${s.branch} 到 origin？`)) return
    const btn = $('push-now')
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
document.addEventListener('keydown',e=>{ if (e.key==='Escape') closeAhead() })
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

function submit(form,fn) {
  form.onsubmit = async e => {
    e.preventDefault()
    if (form.inert) return
    const data = Object.fromEntries(new FormData(form))
    form.inert = true
    try { await fn(data,e.submitter?.value) }
    catch(err) { toast(err.message) }
    finally { form.inert = false }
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
  for (const form of el.querySelectorAll('form')) submit(form,async (data,action)=>{
    if (action==='create') data = {branch:prefix+data.topic.trim()}
    if (action==='clone' && !data.url.trim()) throw Error('请填写远程地址')
    if (action==='open') delete data.url
    if (!data.root) data.head=s.head
    if (!confirm(`确认${labels[action]}？\n${data.root || s.root}\n${data.user || data.branch || s.branch}\n${data.url || ''}`)) return
    try { await api(action,data) } finally { if(!data.root && el.isConnected) await reload() }
    if (data.root && el.isConnected) await refresh(el)
    toast('Git 操作完成')
  })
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
    ? ()=>confirm('放弃未保存的设置？') : null)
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
  const lines = [`/sf ${w.id} ${key}`,`读取 Skill：${root}/.agents/skills/sf/SKILL.md`,
    `执行 CLI 前，请在应用目录（${s.appRoot}）打开 PowerShell，先检查随包的 Node 和 Git。两者均存在时，仅在当前终端将其目录临时置于 PATH 最前；源码版沿用系统环境。`,
    `if ((Test-Path -LiteralPath './runtime/node.exe' -PathType Leaf) -and (Test-Path -LiteralPath './runtime/git/cmd/git.exe' -PathType Leaf)) { $env:Path = "$PWD\\runtime;$PWD\\runtime\\git\\cmd;$env:Path" }`,
    '在同一终端执行 CLI：node ./cli.mjs list',
    `规格仓：${s.root} · 分支：${s.branch}`,`输入：${inputs}；产出：${w.output}`,
    `已有项目或 AR 请运行 node ./cli.mjs context '${key.replaceAll("'","''")}'`]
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
function skills(el) {
  const targets = s.items.filter(i=>['project','ar'].includes(i.type))
  const flows = s.workflows
  const root = s.appRoot.replaceAll('\\','/').replace(/\/+$/,'')
  el.innerHTML = `<div class="stack">${intro('工作流指令助手','选择工作流和目标编号，预览上下文后复制给智能体。此处不会执行指令。')}
    <details class="card"><summary>安装到 OpenBitFun</summary><div class="stack">
    <div class="row"><label>范围<select id="sfScope"><option value="--project">当前项目</option><option value="--global">全局</option></select></label>
    <label>方式<select id="sfMethod"><option>npx</option><option>离线 CMD</option></select></label>
    <label>操作<select id="sfAction"><option value="">安装</option><option value=" --check">检查环境</option><option value=" --update">备份并更新</option></select></label></div>
    <textarea id="sfLine" aria-label="安装命令" readonly rows="2"></textarea>
    <div class="row"><button id="sfCopy">复制命令</button><span role="status" id="sfStatus"></span></div>
    <small id="sfHint"></small><small>自动检查 pptx-builder、uml-studio 和 webapp-testing 文件。安装后请在新会话验证 /sf，缺少可选技能不影响安装。</small></div></details>
    <div class="split"><nav aria-label="工作流列表" class="card stack" id="flows">${flows.map((w,i)=>`<button data-index="${i}"><small>${esc(w.stage)} · ${esc(w.id)}</small>${esc(w.title)}</button>`).join('') || '<div class="muted">暂无可用工作流</div>'}</nav>
    <div class="stack"><section class="card stack"><label>项目或 AR 编号<input list="targets" id="target" autocomplete="off" placeholder="选择或输入编号" value="${esc(targets.find(t=>t.code===code)?.code || targets[0]?.code)}"></label>
    <datalist id="targets">${targets.map(t=>option(t.code,t.title)).join('')}</datalist>
    <div class="row"><button id="opendoc" type="button">打开文档</button></div>
    <div id="description"></div><textarea id="command" aria-label="指令预览" rows="10" readonly></textarea>
    <div class="row"><button id="copy" class="primary">复制指令</button><button id="select">全选</button><button id="preview">预览上下文</button></div></section>
    <div id="context" class="stack" aria-live="polite"></div></div></div></div>`
  function installLine() {
    const offline = $('sfMethod').selectedIndex === 1
    const prefix = offline ? `"${root.replaceAll('/','\\')}\\install-sf.cmd"` : `npx --no-audit --no-update-notifier -- ${location.origin}/sf-install.tgz`
    $('sfLine').value = `${prefix} ${$('sfScope').value}${$('sfAction').value}`
    $('sfStatus').textContent = ''
    $('sfHint').textContent = ($('sfScope').selectedIndex ? '适用于本机所有项目。' : '在目标业务项目根目录执行，安装副本含本机路径，请勿提交。') + (offline ? '请使用 Windows 命令提示符（CMD）。' : '需安装 npx 并保持服务运行；断网时请选择离线 CMD。')
  }
  for(const id of ['sfMethod','sfScope','sfAction']) $(id).onchange = installLine
  installLine()
  $('sfCopy').onclick = async()=>{
    try { await copy($('sfLine').value); $('sfStatus').textContent = '已复制，请在终端执行' }
    catch { $('sfLine').select(); $('sfStatus').textContent = '请按 Ctrl+C 复制' }
  }
  const input = $('target'), command = $('command'), panel = $('context')
  let context, revision = 0
  function update() {
    const w = flows.find(f=>f.id===workflow) || flows[0]
    const id = input.value.trim()
    $('copy').disabled = !id || !w
    $('preview').disabled = !targets.some(t=>t.code===id)
    if (!w) { command.value='暂无可用工作流'; return }
    for (const b of $('flows').children) b.setAttribute('aria-pressed',flows[b.dataset.index]===w)
    const inputs = [].concat(w.inputs || []).join('、')
    $('description').innerHTML=`<h2>${esc(w.title)}</h2><div class="muted">输入：${esc(inputs)}<br>产出：${esc(w.output)}</div>`
    command.value = buildCommand(w, id || '<编号>', s, context)
  }
  $('flows').onclick = e=>{
    const b = e.target.closest('button')
    if (b) { workflow=flows[b.dataset.index].id; update() }
  }
  input.oninput = ()=>{ revision++; context=null; panel.replaceChildren(); update() }
  $('copy').onclick = ()=>copy(command.value)
  $('opendoc').onclick = ()=>{
    const id = input.value.trim()
    if (id) go('docs',id)
    else toast('请先输入项目或 AR 编号')
  }
  $('select').onclick = ()=>{command.focus();command.select()}
  $('preview').onclick = async ()=>{
    const request = ++revision
    code = input.value.trim()
    panel.textContent='正在读取上下文…'
    try {
      const result = await api('context',{code})
      if (request!==revision || !el.isConnected) return
      context = result
      update()
      panel.innerHTML = `<details class="card" open><summary>上下文 · ${esc(code)}</summary>${pre(JSON.stringify(context,null,2))}</details>`
      for (const project of context.projects) for (const repo of project.repositories) {
        const form = document.createElement('form')
        form.className='card stack'
        form.innerHTML=`<h2>${esc(project.code)} / ${esc(repo.id)}</h2><div class="muted">${esc(repo.root || (repo.state==='ambiguous'?'匹配到多个仓库，请缩小搜索范围':'未匹配仓库，请检查本机设置'))}</div>
          <div class="grid"><label>基线<input required name="base" value="${esc(repo.base)}"></label><label>目标分支<input required name="branch" value="${esc(repo.branch)}"></label></div>
          <button ${repo.root?'':'disabled'}>比较本地分支</button><div></div>`
        panel.append(form)
        submit(form,async data=>{
          if(!confirm(`确认比较 ${repo.id} 的 ${data.base} 与 ${data.branch}？`)) return
          form.lastElementChild.replaceChildren()
          const diff = await api('compare',{project:project.code,repo:repo.id,...data})
          form.lastElementChild.innerHTML=pre(JSON.stringify(diff,null,2))
        })
      }
    } catch(e) { if(request===revision) panel.textContent=e.message }
  }
  update()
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
