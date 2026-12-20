// 技能工作流页：目标组合框（项目 / AR / 问题单）→ 按目标推荐工作流 → 预览、复制或发送指令；另含 sf 技能安装命令。
import {buildCommand} from './main.mjs'
import {recommend, sendBridge} from './docs.mjs'
import {codeTitle, esc, confirmDialog} from './ui.mjs'

const TARGET_KEY = 'specflow-skill-target', FLOW_KEY = 'specflow-skill-flow'
const KINDS = [['project','项目'], ['ar','AR 分配需求'], ['issue','问题单']]
const SHORT = {project:'项目', ar:'AR', issue:'问题单'}
const PAGE = {project:'projects', ar:'needs', issue:'issues'}
const STATUS = {draft:'草稿', analyzing:'分析中', developing:'开发中', paused:'挂起', suspended:'挂起', done:'已完成', archived:'已归档'}
const LIMIT = 60 // 每组最多列出的条数，其余提示继续输入缩小范围
let workflow // 当前所选工作流，跨渲染保留

// 模糊匹配：每个关键词须命中编号或标题（子串优先，其次按顺序出现的字符）
const subseq = (text, q) => {
  let j = 0
  for (let k = 0; k < text.length && j < q.length; k++) if (text[k] === q[j]) j++
  return j === q.length
}
function score(t, terms) {
  if (!terms.length) return 1
  const code = t.code.toLowerCase(), title = String(t.title ?? '').toLowerCase()
  let total = 0
  for (const q of terms) {
    const at = title.indexOf(q)
    const s = code === q ? 100 : code.startsWith(q) ? 80 : code.includes(q) ? 60 : at >= 0 ? 50 - Math.min(at, 20)
      : q.length > 1 && subseq(code, q) ? 30 : q.length > 1 && subseq(title, q) ? 15 : 0
    if (!s) return 0
    total += s
  }
  return total
}
function highlight(text, terms) {
  const str = String(text ?? ''), low = str.toLowerCase()
  if (!terms.length || low.length !== str.length) return esc(str)
  const on = new Array(str.length).fill(false)
  for (const q of terms) {
    const at = low.indexOf(q)
    if (at >= 0) { for (let k = 0; k < q.length; k++) on[at + k] = true; continue }
    if (q.length < 2 || !subseq(low, q)) continue
    for (let k = 0, j = 0; k < low.length && j < q.length; k++) if (low[k] === q[j]) { on[k] = true; j++ }
  }
  let out = '', run = '', cur = false
  const flush = () => { if (run) out += cur ? `<mark>${esc(run)}</mark>` : esc(run); run = '' }
  for (let k = 0; k < str.length; k++) { if (on[k] !== cur) { flush(); cur = on[k] } run += str[k] }
  flush()
  return out
}
const stateTag = t => t.status ? `<span class="sk-st" data-st="${esc(t.status)}">${esc(STATUS[t.status] || t.status)}</span>` : ''
const shown = t => t ? `${t.code} · ${t.title ?? ''}` : ''
const pre = text => `<pre class="output">${esc(text)}</pre>`
const chevron = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>'

export function render(el, ctx) {
  const {s, copy, toast} = ctx
  const $ = id => el.querySelector('#' + id)
  const flows = s.workflows || []
  const routes = flows.filter(w => w.stage === '组合流程')
  const singles = flows.filter(w => w.stage !== '组合流程')
  const titles = new Map(singles.map(w => [w.id, w.title]))
  const targets = KINDS.flatMap(([type]) => s.items.filter(i => i.type === type))
  const find = code => code ? targets.find(t => t.code === code) : undefined
  let selected = [ctx.code, localStorage.getItem(TARGET_KEY)].find(find) ||
    (routes.length ? targets.find(t => t.type === 'ar')?.code : '') || targets[0]?.code || ''
  if (!workflow) workflow = localStorage.getItem(FLOW_KEY) || undefined
  const root = s.appRoot.replaceAll('\\','/').replace(/\/+$/,'')
  el.innerHTML = `<div class="stack"><div class="intro"><h2>工作流指令助手</h2><div class="muted">选择已有 AR 后可按场景使用组合流程。只做一步，或处理项目、问题单时，选择单步命令。</div></div>
    <details class="card"><summary>安装到 OpenBitFun</summary><div class="stack">
    <div class="row"><label>范围<select id="sfScope"><option value="--project">当前项目</option><option value="--global">全局</option></select></label>
    <label>方式<select id="sfMethod"><option>npx</option><option>离线 CMD</option></select></label>
    <label>操作<select id="sfAction"><option value="">安装</option><option value=" --check">检查环境</option><option value=" --update">备份并更新</option></select></label></div>
    <textarea id="sfLine" aria-label="安装命令" readonly rows="2"></textarea>
    <div class="row"><button id="sfCopy">复制命令</button><span role="status" id="sfStatus"></span></div>
    <small id="sfHint"></small><small>自动检查 pptx-builder、uml-studio 和 webapp-testing 文件。安装后请在新会话验证 /sf help，缺少可选技能不影响安装。</small></div></details>
    <div class="split"><section class="card sk-flows"><div class="row sk-flows-h">
      <select id="flowMode" aria-label="工作流类型"><option value="route">组合流程</option><option value="single">单步命令</option></select>
      <small>↑↓ 选择，回车复制</small></div><div id="flows" role="listbox" tabindex="0" aria-label="工作流列表"></div></section>
    <div class="stack"><section class="card stack"><div class="sk-target">
      <div class="sk-target-h"><label id="targetLabel" for="target">目标（项目、AR 或问题单）</label><span id="targetKind" class="sk-kind"></span></div>
      <div class="sk-combo"><input id="target" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="targetList" aria-describedby="targetFoot" autocomplete="off" spellcheck="false" placeholder="${targets.length ? '输入编号或标题，检索项目、AR、问题单' : '暂无项目、AR 或问题单'}">
        <button type="button" id="targetToggle" class="sk-combo-btn" tabindex="-1" aria-label="展开目标列表" aria-controls="targetList" aria-expanded="false">${chevron}</button>
        <div class="sk-pop" id="targetPop" hidden><div id="targetList" role="listbox" aria-labelledby="targetLabel"></div><div class="sk-pop-foot" id="targetFoot" aria-live="polite"></div></div></div></div>
    <div id="description"></div><textarea id="command" aria-label="指令预览" rows="10" readonly></textarea>
    <div class="row"><button id="copy" class="primary">复制指令</button><button id="run">在 OpenBitFun 执行</button><button id="select">全选</button><button id="preview">预览上下文</button><button id="opendoc" type="button">打开</button></div>
    <small>上下文仅供本地预览，不会附加到复制或发送的指令中。Agent 按需通过 CLI 的 context 子命令获取。</small></section>
    <div id="context" class="stack" aria-live="polite"></div></div></div></div>`

  // —— 安装命令 ——
  function installLine() {
    const offline = $('sfMethod').selectedIndex === 1
    const prefix = offline ? `node "${root.replaceAll('/','\\')}\\install-sf.mjs"` : `npx --no-audit --no-update-notifier -- ${location.origin}/sf-install.tgz`
    $('sfLine').value = `${prefix} ${$('sfScope').value}${$('sfAction').value}`
    $('sfStatus').textContent = ''
    $('sfHint').textContent = ($('sfScope').selectedIndex ? '适用于本机所有项目。' : '在目标业务项目根目录执行，安装副本含本机路径，请勿提交。') + (offline ? '请使用 Windows 命令提示符（CMD）。' : '需安装 npx 并保持服务运行；断网时请选择离线 CMD。')
  }
  for (const id of ['sfMethod','sfScope','sfAction']) $(id).onchange = installLine
  installLine()
  $('sfCopy').onclick = async () => {
    try { await copy($('sfLine').value); $('sfStatus').textContent = '已复制，请在终端执行' }
    catch { $('sfLine').select(); $('sfStatus').textContent = '请按 Ctrl+C 复制' }
  }

  const input = $('target'), toggle = $('targetToggle'), pop = $('targetPop'), box = $('targetList'), foot = $('targetFoot')
  const command = $('command'), panel = $('context'), list = $('flows')
  let revision = 0
  const subject = () => find(selected)

  // —— 目标组合框 ——
  let options = [], active = -1, open = false, typed = false, selectAll = false
  function setActive(k, scroll = true) {
    active = k
    for (const o of box.querySelectorAll('[role=option]')) o.setAttribute('aria-selected', String(+o.dataset.k === k))
    const o = k >= 0 ? $(`skt-${k}`) : null
    if (o) { input.setAttribute('aria-activedescendant', o.id); if (scroll) o.scrollIntoView({block:'nearest'}) }
    else input.removeAttribute('aria-activedescendant')
  }
  function paintList() {
    const terms = typed ? input.value.trim().toLowerCase().split(/\s+/).filter(Boolean) : []
    const hits = targets.map((t, i) => ({t, i, n:score(t, terms)})).filter(x => x.n > 0)
    if (terms.length) hits.sort((a, b) => b.n - a.n || a.i - b.i)
    options = []
    const mark = x => highlight(x, terms)
    box.innerHTML = KINDS.map(([type, label]) => {
      const all = hits.filter(x => x.t.type === type)
      if (!all.length) return ''
      const rows = all.slice(0, LIMIT).map(({t}) => {
        const k = options.push(t) - 1
        return `<div role="option" id="skt-${k}" data-k="${k}" aria-selected="false"${t.code === selected ? ' data-current="true"' : ''}>${codeTitle(t.code, t.title, {post:stateTag(t), mark})}</div>`
      }).join('')
      const more = all.length - LIMIT
      return `<div role="group" aria-labelledby="skg-${type}"><div class="sk-grp" id="skg-${type}">${label} <small>${all.length}</small></div>${rows}${more > 0 ? `<div class="sk-more">还有 ${more} 项未列出，继续输入以缩小范围</div>` : ''}</div>`
    }).join('') || `<div class="sk-empty">${targets.length ? '没有匹配的目标，换个编号或标题关键词试试' : '暂无项目、AR 或问题单，请先在对应页面新建'}</div>`
    foot.textContent = hits.length ? `${terms.length ? `匹配 ${hits.length} 项` : `共 ${hits.length} 项`} · ↑↓ 移动，回车选择，Esc 关闭` : '无匹配项 · Esc 关闭'
    setActive(typed ? (options.length ? Math.max(0, options.indexOf(hits[0]?.t)) : -1) : options.findIndex(t => t.code === selected)) // 检索时定位到最佳匹配
  }
  function openList() {
    if (open) return paintList()
    if (!typed) input.select() // 未输入时全选，直接键入即替换为检索词
    open = true
    pop.hidden = false
    input.setAttribute('aria-expanded', 'true')
    toggle.setAttribute('aria-expanded', 'true')
    toggle.setAttribute('aria-label', '收起目标列表')
    paintList()
  }
  function closeList() {
    open = typed = false
    pop.hidden = true
    input.setAttribute('aria-expanded', 'false')
    toggle.setAttribute('aria-expanded', 'false')
    toggle.setAttribute('aria-label', '展开目标列表')
    input.removeAttribute('aria-activedescendant')
  }
  const restore = () => { input.value = shown(subject()) }
  function paintKind() {
    const t = subject()
    $('targetKind').innerHTML = t ? `${SHORT[t.type]}${stateTag(t)}` : ''
    $('opendoc').textContent = t ? `打开${SHORT[t.type]}` : '打开'
    $('opendoc').title = t ? `前往${{project:'项目管理', ar:'需求管理', issue:'问题单'}[t.type]}查看 ${t.code} 及其文档` : '请先选择目标'
  }
  function choose(code) {
    const changed = code !== selected
    selected = code
    localStorage.setItem(TARGET_KEY, code)
    closeList()
    restore()
    if (document.activeElement === input) input.select() // 选中后再键入即重新检索
    paintKind()
    if (changed) { revision++; panel.replaceChildren(); paintFlows(true, mode.disabled ? undefined : mode.value) }
    update()
  }
  input.onfocus = () => { selectAll = true; openList() }
  input.onmouseup = e => { if (selectAll) { e.preventDefault(); input.select() } selectAll = false }
  input.onclick = () => { if (!open) openList() }
  const search = () => { selectAll = false; typed = true; openList() }
  input.oninput = e => { if (!e.isComposing) search() } // 输入法组字期间不检索，组字结束再检索
  input.addEventListener('compositionend', search)
  input.onblur = () => { selectAll = false; closeList(); restore() }
  input.onkeydown = e => {
    if (e.isComposing || e.keyCode === 229) return // 输入法确认候选的回车/方向键不处理
    selectAll = false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return openList()
      const n = options.length, down = e.key === 'ArrowDown'
      if (n) setActive(active < 0 ? (down ? 0 : n - 1) : (active + (down ? 1 : -1) + n) % n)
    } else if (e.key === 'Enter') {
      if (open && options[active]) { e.preventDefault(); choose(options[active].code) }
    } else if (e.key === 'Escape') {
      if (!open && input.value === shown(subject())) return
      e.preventDefault()
      e.stopPropagation()
      closeList()
      restore()
      input.select()
    } else if (e.key === 'Tab' && open) { closeList(); restore() }
  }
  pop.onmousedown = e => e.preventDefault() // 保持输入框焦点，点击选项或滚动条不触发失焦
  box.onclick = e => {
    const o = e.target.closest('[role=option]')
    if (o) choose(options[+o.dataset.k].code)
  }
  box.onpointermove = e => {
    const o = e.target.closest('[role=option]')
    if (o && +o.dataset.k !== active) setActive(+o.dataset.k, false)
  }
  toggle.onmousedown = e => e.preventDefault()
  toggle.onclick = () => {
    if (open) { closeList(); restore(); return }
    if (document.activeElement === input) openList()
    else input.focus()
  }

  // —— 工作流列表与指令 ——
  const mode = $('flowMode')
  const canCombine = () => subject()?.type === 'ar' && routes.length > 0
  const currentFlow = () => (canCombine() && mode.value === 'route' ? routes : singles).find(w => w.id === workflow)
  mode.onchange = () => {
    paintFlows(true, mode.value)
    if (workflow) localStorage.setItem(FLOW_KEY, workflow)
    update()
  }
  function paintFlows(pick, requested) {
    mode.disabled = !canCombine()
    mode.value = mode.disabled ? 'single' : requested || (!pick && titles.has(workflow) ? 'single' : 'route')
    list.removeAttribute('aria-activedescendant')
    if (mode.value === 'route') {
      if (!currentFlow()) workflow = routes[0].id
      list.innerHTML = routes.map(w => `<div role="option" id="wf-${esc(w.id)}" data-id="${esc(w.id)}" aria-selected="${w.id === workflow}">
        <span class="sk-t">${esc(w.title)}</span><small>${esc(w.scene)}</small></div>`).join('')
      return
    }
    const rows = recommend(singles, subject(), '', '', s.files)
    if ((pick && rows[0]?.score) || !currentFlow()) workflow = rows[0]?.w.id
    list.innerHTML = rows.map(({w, why}, i) => `<div role="option" id="wf-${esc(w.id)}" data-id="${esc(w.id)}" aria-selected="${w.id === workflow}"${why.length ? ' class="rec"' : ''}><span class="sk-t">${esc(w.title)}${why.length ? `<i>${i === 0 ? '首选' : '推荐'}</i>` : ''}</span><small>${esc(w.stage)} · ${esc(w.id)}</small>${why.length ? `<span class="sk-why">${why.map(x => `<em>${esc(x)}</em>`).join('')}</span>` : ''}</div>`).join('') || '<div class="muted">暂无可用工作流</div>'
  }
  function pickFlow(id) {
    workflow = id
    localStorage.setItem(FLOW_KEY, id)
    update()
  }
  function update() {
    const w = currentFlow()
    const t = subject(), id = t?.code || ''
    $('copy').disabled = $('run').disabled = !id || !w
    $('preview').disabled = $('opendoc').disabled = !t
    if (!w) { $('description').replaceChildren(); command.value = '暂无可用工作流'; return }
    for (const o of list.children) {
      const on = o.dataset.id === w.id
      o.setAttribute('aria-selected', on)
      if (on) { list.setAttribute('aria-activedescendant', o.id); o.scrollIntoView({block:'nearest'}) }
    }
    const inputs = [].concat(w.inputs || []).join('、')
    $('description').innerHTML = mode.value === 'route'
      ? `<h2>${esc(w.title)} · 组合流程</h2><div class="muted">${esc(w.scene)}<br>步骤：${esc(w.steps.map(id => titles.get(id) || id).join(' → '))}</div>`
      : `<h2>${esc(w.title)}</h2><div class="muted">输入：${esc(inputs || '—')}<br>产出：${esc(w.output || '—')}</div>`
    command.value = buildCommand(w, id || '<编号>', s)
  }
  list.onclick = e => {
    const o = e.target.closest('[role=option]')
    if (o) pickFlow(o.dataset.id)
  }
  list.onkeydown = e => {
    const rows = [...list.querySelectorAll('[role=option]')]
    const at = rows.findIndex(o => o.dataset.id === workflow)
    const to = {ArrowDown:at + 1, ArrowUp:at - 1, Home:0, End:rows.length - 1}[e.key]
    if (to !== undefined && rows.length) { e.preventDefault(); pickFlow(rows[Math.max(0, Math.min(rows.length - 1, to))].dataset.id) }
    else if (e.key === 'Enter' && !$('copy').disabled) { e.preventDefault(); copy(command.value) }
  }
  $('copy').onclick = () => copy(command.value)
  $('run').onclick = async () => {
    const t = subject(), w = currentFlow()
    if (!t || !w) { toast('请先选择目标和工作流'); return }
    $('run').disabled = true
    try { await sendBridge(ctx, w, t.code, t, command.value) } catch (e) { toast(e.message) }
    finally { update() }
  }
  $('opendoc').onclick = () => {
    const t = subject()
    if (t) ctx.go(PAGE[t.type], t.code)
    else toast('请先选择项目、AR 或问题单')
  }
  $('select').onclick = () => { command.focus(); command.select() }
  $('preview').onclick = async () => {
    const t = subject()
    if (!t) return
    const request = ++revision, code = t.code
    panel.textContent = '正在读取上下文…'
    try {
      const context = await ctx.api('context', {code})
      if (request !== revision || !el.isConnected) return
      panel.innerHTML = `<details class="card" open><summary>上下文 · ${esc(code)}</summary>${pre(JSON.stringify(context, null, 2))}</details>`
      for (const project of context.projects || []) for (const repo of project.repositories || []) {
        const form = document.createElement('form')
        form.className = 'card stack'
        form.innerHTML = `<h2>${esc(project.code)} / ${esc(repo.id)}</h2><div class="muted">${esc(repo.root || (repo.state === 'ambiguous' ? '匹配到多个仓库，请缩小搜索范围' : '未匹配仓库，请检查本机设置'))}</div>
          <div class="grid"><label>基线<input required name="base" value="${esc(repo.base)}"></label><label>目标分支<input required name="branch" value="${esc(repo.branch)}"></label></div>
          <button ${repo.root ? '' : 'disabled'}>比较本地分支</button><div></div>`
        panel.append(form)
        form.onsubmit = async e => {
          e.preventDefault()
          if (form.inert) return
          const data = Object.fromEntries(new FormData(form))
          if (!(await confirmDialog({title:'比较本地分支？', message:`${repo.id} · ${data.base} → ${data.branch}`, confirmLabel:'比较分支'})) || !form.isConnected) return
          form.inert = true
          try {
            form.lastElementChild.replaceChildren()
            const diff = await ctx.api('compare', {project:project.code, repo:repo.id, ...data})
            form.lastElementChild.innerHTML = pre(JSON.stringify(diff, null, 2))
          } catch (err) { toast(err.message) }
          finally { form.inert = false }
        }
      }
    } catch (e) { if (request === revision) panel.textContent = e.message }
  }

  restore()
  paintKind()
  paintFlows(!flows.some(f => f.id === workflow))
  update()
}
