const results = {passed:'通过', failed:'失败', blocked:'阻塞'}
const types = {project:'项目', ir:'IR', sr:'SR', ar:'AR', case:'用例', group:'分组'}
const limit = 8 * 1024 * 1024
const list = value => Array.isArray(value) ? value : []
const name = item => [item.code, item.title].filter(Boolean).join(' · ')
const files = item => list(item.attachments).filter(f => f?.id && f.name)
const size = n => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(2)} MiB`
const icons = {
  table:'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11', tree:'M2 9h6v6H2zM16 3h6v6h-6zM16 15h6v6h-6zM8 12h4M16 6h-4v12h4',
  add:'M5 12h14M12 5v14', minus:'M5 12h14', close:'M6 6l12 12M6 18L18 6', copy:'M9 9h12v12H9zM15 6V3H3v12h3',
  edit:'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4', run:'M7 4l12 8-12 8z', doc:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4',
  upload:'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5', download:'M12 3v13M7 11l5 5 5-5M4 15v5h16v-5', trash:'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6',
  expand:'M5 9l7-6 7 6M5 15l7 6 7-6', fold:'M5 3l7 6 7-6M5 21l7-6 7 6', check:'M4 12l5 5L20 6', folder:'M3 5h6l2 2h10v12H3z'
}
const icon = key => key ? `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="${icons[key]}"/></svg>` : ''

function encode(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader()
    reader.onerror = reader.onabort = () => reject(Error(`无法读取 ${file.name}，请移除后重新选择`))
    reader.onload = () => resolve({name:file.name, base64:reader.result.slice(reader.result.indexOf(',') + 1)})
    reader.readAsDataURL(file)
  })
}

function indexCases(items) {
  const index = new Map(), children = new Map(), invalid = new Set()
  let skipped = 0
  for (const x of list(items)) {
    if (!x || typeof x.code !== 'string' || !x.code || index.has(x.code)) { skipped++; continue }
    index.set(x.code,x)
  }
  const ofType = type => [...index.values()].filter(x=>x.type === type)
  const parent = (x,type) => {
    const p = index.get(x?.parent)
    return p?.type === type ? p : null
  }
  const checked = new Set()
  function checkChain(test) {
    const seen = new Set()
    let current = test
    while (current?.type === 'case' && current.parent === test.parent && current.parentCase && !checked.has(current) && !seen.has(current)) {
      seen.add(current)
      current = index.get(current.parentCase)
    }
    const broken = current?.type !== 'case' || current.parent !== test.parent || seen.has(current) || invalid.has(current)
    for (const item of seen) {
      checked.add(item)
      if (broken) invalid.add(item)
    }
  }
  const groupOf = x => {
    const g = x?.group ? index.get(x.group) : null
    return g?.type === 'group' && g.parent === x.parent ? g : null
  }
  const ars = ofType('ar'), stats = new Map()
  for (const a of ars) stats.set(a,{tests:[], covered:new Set(), ac:list(a.ac).filter(c=>c?.code)})
  for (const t of ofType('case')) {
    const group = stats.get(parent(t,'ar'))
    if (!group) { skipped++; continue }
    group.tests.push(t)
    for (const id of list(t.acIds)) group.covered.add(id)
    checkChain(t)
  }
  for (const group of stats.values()) group.count = group.ac.filter(c=>group.covered.has(c.code)).length
  for (const x of index.values()) {
    const expected = {sr:'ir',ar:'sr',group:'ar',case:'ar',run:'case'}[x.type]
    if (!expected) continue
    const owner = parent(x,expected)
    if (!owner) { if (!['case','group'].includes(x.type)) skipped++; continue }
    let p = owner
    if (x.type === 'case') {
      const g = groupOf(x)
      if (g) p = g
      if (x.parentCase && !invalid.has(x) && index.get(x.parentCase)) p = index.get(x.parentCase)
    }
    if (!children.has(p)) children.set(p,[])
    children.get(p).push(x)
  }
  const below = x => children.get(x) || []
  const history = t => below(t).filter(x=>x.type === 'run')
  const irOf = a => parent(parent(a,'sr'),'ir')
  const groupsOf = a => [...index.values()].filter(x=>x.type === 'group' && x.parent === a?.code)
  return {index,ars,stats,invalid,skipped,below,history,irOf,irs:ofType('ir'),projects:ofType('project'),groupsOf,groupOf}
}

let restoring
let panelMemory
const writer = {chain:Promise.resolve(), n:0, error:null}
const typeRank = ['project','ir','sr','ar','group','case','run','issue','igroup']
const sortItems = items => items.sort((a,b)=>typeRank.indexOf(a.type)-typeRank.indexOf(b.type) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
const blank = () => ({externalId:'',status:'',module:'',steps:'',expected:'',example:'',result:'',evidence:'',mode:'standard',acIds:[],ac:[],repositories:[]})

export function render(el,ctx) {
  const {s,esc} = ctx
  const root = document.createElement('section')
  root.className = 'sf-cases'
  el.replaceChildren(root)
  let {index,ars,stats,invalid,skipped,below,history,irOf,irs,projects,groupsOf,groupOf} = indexCases(s.items)
  const safe = v => esc(String(v ?? ''))
  const readonly = !s.writable
  const selected = index.get(ctx.code)
  const current = selected?.type === 'run' ? index.get(selected.parent) : selected
  const ar = current?.type === 'case' ? index.get(current.parent) : current?.type === 'ar' ? current : null
  const restore = restoring && restoring.root === s.root && restoring.branch === s.branch && restoring.code === ctx.code ? restoring : null
  restoring = null
  const memory = panelMemory && panelMemory.root === s.root && panelMemory.branch === s.branch ? panelMemory.panel : null
  let scope = restore ? index.get(restore.scope) : ['ir','project'].includes(selected?.type) ? selected : undefined
  let tree = restore ? restore.tree : !!scope
  let target = restore ? index.get(restore.target) : ar ? current : null
  if (restore?.previous) target = stats.get(target)?.tests.find(t=>!restore.previous.has(t.code)) || target
  let panel = memory || null
  if (panel?.code && !index.get(panel.code) && panel.kind !== 'edit') panel = null
  if (panel?.kind === 'edit' && panel.caseCode && !index.get(panel.caseCode)) panel = null
  const folded = new Set(restore?.folded)
  const locations = new Map()
  let selCode = target?.code || ''
  function reindex() {
    ;({index,ars,stats,invalid,skipped,below,history,irOf,irs,projects,groupsOf,groupOf} = indexCases(s.items))
    if (target) target = index.get(target.code) || null
    if (scope) scope = index.get(scope.code)
  }
  const option = (v,label,value) => `<option value="${safe(v)}" ${v===value?'selected':''}>${safe(label)}</option>`
  const empty = msg => `<div class="sc-empty">${safe(msg)}</div>`
  const button = (action,label,item,svg='',cls='',disabled=false,attrs='') => `<button type="button" data-action="${action}" data-code="${safe(item?.code ?? '')}" class="${cls}" ${disabled?'disabled':''} ${attrs}>${icon(svg)}${safe(label)}</button>`
  const copy = x => button('copy','复制路径',x,'copy','',!x.path || !s.root)
  const create = a => button('new','新建用例',a,'add','sc-primary',readonly)
  const controls = (t,inline=false) => button('edit','编辑',t,'edit','',readonly) + button('record','记录执行',t,'run',inline?'':'sc-primary',readonly) + copy(t)
  const owner = x => x?.type === 'case' ? index.get(x.parent) : x
  const warn = t => invalid.has(t) ? '<span class="sc-tag sc-gap">上级异常</span>' : ''
  const text = (title,value) => `<section><h3>${title}</h3><pre>${safe(value || '暂无')}</pre></section>`
  const feedback = err => {
    const alert = root.querySelector('dialog[open] [role=alert]') || root.querySelector('.sc-side form [role=alert]')
    if (alert) alert.textContent = err.message
    else ctx.toast(err.message)
  }
  const mark = code => {
    for (const n of root.querySelectorAll('.sc-current')) n.classList.remove('sc-current')
    locations.get(code)?.classList.add('sc-current')
  }
  const setPanel = next => {
    panel = next
    panelMemory = {root:s.root, branch:s.branch, panel:next}
    if (next?.code) { selCode = next.code; mark(selCode) }
    paintSide()
  }

  function row(t) {
    const runs = history(t), count = files(t).length
    const g = groupOf(t)
    const records = runs.map(r=>`<tr class="sc-run" hidden><td colspan="2">${safe(name(r))}</td><td><span class="sc-tag" data-result="${safe(r.result)}">${safe(results[r.result] || r.result)}</span></td><td class="sc-proof">${safe(r.evidence || '—')}</td><td>${copy(r)}</td></tr>`).join('')
    return `<tr data-case="${safe(t.code)}" data-group="${safe(g?.code || '')}"><td>${button('show',name(t),t,'','sc-link')}${warn(t)}${t.parentCase ? `<small>上级 · ${safe(t.parentCase)}</small>` : ''}</td>
      <td>${safe(g ? `${g.code} ${g.title}` : '—')}</td><td>${safe(t.module || '—')}</td><td>${safe(list(t.acIds).join('、') || '—')}</td>
      <td>${button('history',`执行 ${runs.length} 条`,t,'','',!runs.length,'aria-expanded="false"')}</td>
      <td><div class="sc-tools">${button('example',count ? `示例 · ${count} 附件` : '示例',t,'doc')}${controls(t,true)}</div></td></tr>${records}`
  }
  function group(a) {
    const {tests,ac,covered,count} = stats.get(a)
    const tags = ac.map(c=>`<span class="sc-tag ${covered.has(c.code)?'':'sc-gap'}" title="${safe(c.title)}">${safe(c.code)} · ${covered.has(c.code)?'已覆盖':'未覆盖'}</span>`).join('')
    const groups = groupsOf(a)
    const filter = groups.length ? `<label class="sc-filter">分组<select data-filter="${safe(a.code)}">${option('','全部分组','')}${option('__none','未分组','')}${groups.map(g=>option(g.code,`${g.code} · ${g.title}`,'')).join('')}</select></label>` : ''
    return `<details class="sc-panel" data-ar="${safe(a.code)}" ${!target || owner(target)===a ? 'open' : ''}>
      <summary>${safe(name(a))}<small>${tests.length} 用例 · AC ${count}/${ac.length}</small></summary>
      <div class="sc-tools sc-actions">${tags || '<small>暂无验收条件</small>'}<span class="sc-fill"></span>${filter}${button('map','树中定位',a,'tree','',!irOf(a) && scope?.type!=='project')}${button('docs','需求文档',a,'doc')}${button('newgroup','新增分组',a,'folder','',readonly)}${create(a)}</div>
      ${tests.length ? `<div class="sc-scroll" tabindex="0" role="region" aria-label="${safe(a.code)} 用例"><table><thead><tr><th>用例 / 标题</th><th>分组</th><th>模块</th><th>覆盖 AC</th><th>执行记录</th><th>操作</th></tr></thead><tbody>${tests.map(row).join('')}</tbody></table></div>` : empty('尚未添加用例')}
    </details>`
  }

  function buildLi(x,kids) {
    const isAR = x.type === 'ar', test = x.type === 'case', isGroup = x.type === 'group'
    const li = document.createElement('li')
    const open = !folded.has(x.code)
    const toggle = kids ? button('toggle','',x,open?'minus':'add','sc-toggle',false,`aria-expanded="${open}" aria-label="切换 ${safe(x.code)} 下级"`) : ''
    const count = test ? files(x).length : 0
    const info = isAR ? `${stats.get(x).tests.length} 用例` : isGroup ? `${below(x).filter(c=>c.type==='case').length} 用例` : test ? `${history(x).length} 次执行${count ? ` · ${count} 附件` : ''}` : `${kids} 下级`
    const label = test ? '查看用例详情' : isGroup ? '查看分组，双击重命名' : '查看需求摘要，双击展开或折叠'
    const quick = readonly ? '' : isAR
      ? button('new','',x,'add','sc-quick',false,'aria-label="新建用例" title="新建用例"') + button('newgroup','',x,'folder','sc-quick sc-quick2',false,'aria-label="新增分组" title="新增分组"')
      : isGroup ? button('newin','',x,'add','sc-quick',false,'aria-label="在此分组新建用例" title="在此分组新建用例"') : ''
    li.innerHTML = `<div class="sc-node" data-kind="${x.type}" data-owner="${safe(isAR ? x.code : x.parent)}"><button type="button" class="sc-title" data-action="node" data-code="${safe(x.code)}" title="${safe(name(x))} · ${label}" ${test && !readonly ? `draggable="true" data-drag="${safe(x.code)}"` : ''}>
      <small><b>${types[x.type]}</b>${safe(x.code)}</small><strong>${safe(x.title || '未命名')}</strong><small>${info}${warn(x)}</small></button>
      ${quick}${toggle}</div>`
    return li
  }

  function drawTree(area,visible) {
    if (!scope) { area.innerHTML = empty('请先创建 IR 或项目'); return }
    const linked = new Set(visible)
    const unmatched = visible.filter(a=>!irOf(a))
    for (const a of visible) { linked.add(index.get(a.parent)); linked.add(irOf(a)) }
    const branches = x => {
      if (x.type === 'project') return [...irs.filter(ir=>linked.has(ir)),...unmatched]
      return below(x).filter(c=>c.type !== 'run' && (scope.type !== 'project' || c.type === 'case' || linked.has(c) || (c.type === 'group' && (c.code === selCode || below(c).some(k=>k.type === 'case')))))
    }
    const canvas = document.createElement('div')
    canvas.className = 'sc-canvas'
    canvas.tabIndex = 0
    canvas.setAttribute('role','region')
    canvas.setAttribute('aria-label','用例思维导图，可用方向键浏览节点')
    canvas.innerHTML = '<ul class="sc-tree"></ul>'
    const pending = [[scope,canvas.firstElementChild]]
    const seen = new Set()
    while (pending.length) {
      const [x,parent] = pending.pop()
      if (seen.has(x)) continue
      seen.add(x)
      const kids = branches(x), open = !folded.has(x.code)
      const li = buildLi(x,kids.length)
      parent.append(li)
      locations.set(x.code,li.querySelector('.sc-title'))
      if (kids.length) {
        const ul = document.createElement('ul')
        ul.hidden = !open
        li.append(ul)
        for (let i = kids.length-1; i >= 0; i--) pending.push([kids[i],ul])
      }
    }
    area.append(canvas)
    if (!visible.length) area.insertAdjacentHTML('beforeend',empty(scope.type==='project'?'该项目暂未关联 AR，请在需求管理中关联项目':'当前 IR 下暂无 AR 需求'))
  }

  function locate(entry,focus) {
    if (!entry) return
    entry.classList.add('sc-current')
    const canvas = entry.closest('.sc-canvas')
    if (canvas) {
      for (let li = entry.closest('li').parentElement.closest('li'); li; li = li.parentElement.closest('li')) {
        if (li.lastElementChild.hidden) toggle(li.firstElementChild.querySelector('.sc-toggle'),true)
      }
      const box = canvas.getBoundingClientRect(), rect = entry.getBoundingClientRect()
      canvas.scrollTop += rect.top - box.top + (rect.height - box.height) / 2
      canvas.scrollLeft += rect.left - box.left + (rect.width - box.width) / 2
    } else entry.scrollIntoView({block:'nearest',inline:'nearest'})
    if (focus) entry.focus({preventScroll:true})
  }

  function visibleArs() {
    if (tree && !scope) scope = irOf(owner(target)) || irs[0] || projects[0]
    return ars.filter(a=>!scope || (scope.type==='ir' ? irOf(a)===scope : list(a.projectIds).includes(scope.code)))
  }
  function totals(visible) {
    const groups = visible.map(a=>stats.get(a)), tests = groups.flatMap(g=>g.tests)
    const total = groups.reduce((n,g)=>n+g.ac.length,0), count = groups.reduce((n,g)=>n+g.count,0)
    const runs = tests.reduce((n,t)=>n+history(t).length,0)
    return {tests:tests.length, runs, total, count}
  }
  const tally = m => `${m.tests} 用例 · ${m.runs} 次执行`
  const cover = m => `验收覆盖 ${m.count}/${m.total}${m.total?' · '+Math.round(m.count/m.total*100)+'%':''}`
  function refreshHead() {
    const m = totals(visibleArs()), n = root.querySelector('.sc-n'), c = root.querySelector('.sc-cov')
    if (n) n.textContent = tally(m)
    if (c) c.textContent = cover(m)
  }
  function fillBody(keep=false) {
    locations.clear()
    const visible = visibleArs()
    const area = root.querySelector('.sc-content')
    const canvas = area.querySelector('.sc-canvas')
    const pos = keep && canvas ? [canvas.scrollTop,canvas.scrollLeft] : null
    const top = keep ? area.scrollTop : 0
    const opened = keep && !tree ? new Map([...area.querySelectorAll('details[data-ar]')].map(d=>[d.dataset.ar,d.open])) : null
    area.replaceChildren()
    if (tree) drawTree(area,visible)
    else {
      area.innerHTML = visible.map(group).join('') || empty(scope?'当前范围暂无 AR 需求，请切换范围':'请先创建 AR 需求')
      for (const d of area.querySelectorAll('[data-ar]')) locations.set(d.dataset.ar,d.querySelector('summary'))
      for (const tr of area.querySelectorAll('[data-case]')) locations.set(tr.dataset.case,tr.querySelector('.sc-link'))
      if (opened) for (const d of area.querySelectorAll('details[data-ar]')) if (opened.has(d.dataset.ar)) d.open = opened.get(d.dataset.ar)
    }
    if (keep) {
      area.scrollTop = top
      const next = area.querySelector('.sc-canvas')
      if (pos && next) { next.scrollTop = pos[0]; next.scrollLeft = pos[1] }
    }
    locations.get(selCode)?.classList.add('sc-current')
    return visible
  }
  function reveal(code) {
    const entry = locations.get(code)
    if (!entry) return
    entry.closest('details')?.setAttribute('open','')
    for (let li = entry.closest('li')?.parentElement.closest('li'); li; li = li.parentElement.closest('li')) {
      if (li.lastElementChild.hidden) toggle(li.firstElementChild.querySelector('.sc-toggle'),true)
    }
    entry.scrollIntoView({block:'nearest',inline:'nearest'})
  }

  function paint(focus='') {
    const visible = visibleArs()
    const m = totals(visible)
    const options = (label,items) => items.length ? `<optgroup label="${label}">${items.map(x=>option(x.code,`${label} · ${name(x)}`,scope?.code)).join('')}</optgroup>` : ''
    const selectedLabel = 'HTMLSelectedContentElement' in window && CSS.supports('appearance','base-select')
      ? '<button type="button"><selectedcontent></selectedcontent></button>' : ''
    const mode = (key,label,active) => button(key,label,null,key,'',false,`aria-pressed="${active}"`)
    root.innerHTML = `<header class="sc-tools"><h2>用例概览</h2>${readonly?'<small>只读</small>':''}<small class="sc-n">${tally(m)}</small>
      <span class="sc-tag sc-cov">${cover(m)}</span><span class="sc-fill"></span>
      <div class="sc-switch" role="group" aria-label="用例视图">${mode('table','表格',!tree)}${mode('tree','思维导图',tree)}</div></header>
      <div class="sc-tools sc-bar"><label>${tree?'根节点':'范围'}<select ${tree && !irs.length && !projects.length?'disabled':''}>${selectedLabel}${tree?'':option('','全部 AR',scope?.code || '')}${options('IR',irs)}${options('项目',projects)}</select></label>
      <span class="sc-fill"></span>${readonly?'':button('tbgroup','加分组',null,'folder','',false,'title="在选中的需求下新建分组"')+button('tbcase','加用例',null,'add','sc-primary',false,'title="在选中的分组或需求下新建用例"')}${button('expand','全部展开',null,'expand')}${button('fold','全部折叠',null,'fold')}</div>
      ${skipped || invalid.size ? `<div class="sc-warning" role="status">${skipped?`${skipped} 条编号或归属异常，部分层级无法显示。`:''}${invalid.size?`${invalid.size} 条上级用例异常，已平铺至所属 AR。`:''}</div>` : ''}
      <div class="sc-wrap"><div class="sc-content"></div><aside class="sc-side" hidden aria-label="详情侧边栏"></aside></div>`
    const picker = root.querySelector('.sc-bar select')
    picker.onchange = () => { scope = index.get(picker.value); target = null; folded.clear(); paint('picker') }
    fillBody()
    paintSide()
    const entry = locations.get(target?.code) || (tree && locations.get(scope?.code))
    if (focus === 'picker') picker.focus()
    if (focus === 'mode') root.querySelector('[aria-pressed=true]').focus()
    requestAnimationFrame(()=>{ if (entry?.isConnected) locate(entry,focus==='node') })
  }

  function toggle(btn,open) {
    const children = btn.closest('li').lastElementChild
    children.hidden = !open
    btn.setAttribute('aria-expanded',String(open))
    btn.innerHTML = icon(open?'minus':'add')
    if (open) folded.delete(btn.dataset.code)
    else folded.add(btn.dataset.code)
  }
  root.addEventListener('keydown',e=>{
    const node = e.target.closest('.sc-title')
    if (!node || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'F2') {
      e.preventDefault()
      return startRename(node.dataset.code)
    }
    const li = node.closest('li'), btn = node.parentElement.querySelector('.sc-toggle')
    const collapsed = btn?.getAttribute('aria-expanded') === 'false'
    let next
    if (e.key === 'ArrowRight') {
      if (collapsed) toggle(btn,true)
      else next = li.querySelector(':scope > ul .sc-title')
    } else if (e.key === 'ArrowLeft') {
      if (btn && !collapsed) toggle(btn,false)
      else next = li.parentElement.closest('li')?.querySelector('.sc-title')
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const all = [...locations.values()].filter(el=>!el.closest('[hidden]'))
      next = all[all.indexOf(node)+(e.key==='ArrowUp'?-1:1)]
    } else return
    e.preventDefault()
    next?.focus()
  })

  // drag & drop: move case onto group / ar / sibling case nodes
  let dragCode = null, dragTest = null, overNode = null
  const clearOver = () => { overNode?.classList.remove('sc-over'); overNode = null }
  const dropTarget = node => {
    const kind = node?.dataset.kind
    if (!dragTest || !['group','ar','case'].includes(kind) || node.dataset.owner !== dragTest.parent) return null
    const code = node.querySelector('.sc-title')?.dataset.code
    if (code === dragCode) return null
    const group = kind === 'group' ? code : kind === 'case' ? index.get(code)?.group || '' : ''
    return {group}
  }
  root.addEventListener('dragstart',e=>{
    const node = e.target.closest('[data-drag]')
    if (!node || readonly) { dragCode = dragTest = null; return }
    dragCode = node.dataset.drag
    dragTest = index.get(dragCode)
    if (dragTest?.type !== 'case') { dragCode = dragTest = null; return }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain',dragCode)
  })
  root.addEventListener('dragend',()=>{
    dragCode = dragTest = null
    clearOver()
  })
  root.addEventListener('dragover',e=>{
    if (!dragCode) return
    const node = e.target.closest('.sc-node')
    if (node !== overNode) {
      clearOver()
      if (node && dropTarget(node)) { overNode = node; node.classList.add('sc-over') }
    }
    if (!overNode) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  })
  root.addEventListener('dragleave',e=>{
    if (overNode && !overNode.contains(e.relatedTarget)) clearOver()
  })
  root.addEventListener('drop',e=>{
    const node = e.target.closest('.sc-node')
    const hit = dragCode && !readonly && node ? dropTarget(node) : null
    const code = dragCode
    clearOver()
    dragCode = dragTest = null
    if (!hit) return
    e.preventDefault()
    try { moveToGroup(index.get(code),hit.group) }
    catch (err) { feedback(err) }
  })

  // optimistic local edits, committed in the background through a serial queue
  const idOf = code => s.items.find(x=>x.code === code)?.id
  const patchLocal = (code,fields) => { s.items = s.items.map(x=>x.code === code ? {...x,...fields} : x) }
  const dirOf = a => a.path.slice(0,a.path.lastIndexOf('/'))
  function commit(build) {
    const sr = s
    writer.n++
    ctx.setGuard?.(()=>writer.n ? writer.chain.then(()=>true) : true)
    writer.chain = writer.chain.then(async ()=>{
      if (writer.error) return
      try {
        const data = build()
        if (!data) return
        const r = await ctx.api('mutate',{...data,head:sr.head})
        sr.head = r.head
        const got = new Map(list(r.items).map(x=>[x.code,x]))
        if (got.size) {
          sr.items = sr.items.map(x=>{
            const g = got.get(x.code)
            return g ? {...x,id:g.id,path:g.path,createdAt:g.createdAt,createdBy:g.createdBy,updatedAt:g.updatedAt,updatedBy:g.updatedBy} : x
          })
          if (root.isConnected && sr === s) reindex()
        }
      } catch (err) { writer.error = err }
    }).then(async ()=>{
      if (--writer.n) return
      const err = writer.error
      if (!err) return
      writer.error = null
      ctx.toast(`${err.message}，已还原`)
      try { Object.assign(sr,await ctx.api('state')) } catch {}
      if (root.isConnected && sr === s) { reindex(); fillBody(true); refreshHead(); refreshSide() }
    })
    return writer.chain
  }
  const drain = () => writer.chain
  function refreshSide() {
    if (!panel || panel.kind === 'edit') return
    if (panel.code && !index.get(panel.code)) { panel = null; panelMemory = {root:s.root,branch:s.branch,panel:null} }
    paintSide()
  }
  function patchRow(code) {
    const tr = root.querySelector(`tr[data-case="${CSS.escape(code)}"]`), t = index.get(code)
    if (!tr || !t) return
    const g = groupOf(t)
    tr.dataset.group = g?.code || ''
    tr.children[1].textContent = g ? `${g.code} ${g.title}` : '—'
  }
  function moveToGroup(test,groupCode) {
    const code = test.code
    const oldGroup = index.get(code)?.group || ''
    if (oldGroup === groupCode) return
    patchLocal(code,{group:groupCode})
    reindex()
    selCode = code
    if (tree) { if (!moveNode(code,oldGroup)) fillBody(true); reveal(code) } else patchRow(code)
    mark(code)
    refreshSide()
    commit(()=>{ const id = idOf(code); return id && {op:'upsert',item:{id,type:'case',group:groupCode}} })
  }
  const hostOf = t => t.parentCase && !invalid.has(t) && index.get(t.parentCase) ? t.parentCase : groupOf(t)?.code || t.parent
  function refreshInfo(c) {
    const x = index.get(c), el = locations.get(c)?.querySelector('small:last-child')
    if (!el) return
    if (x?.type === 'group') el.textContent = `${below(x).filter(k=>k.type === 'case').length} 用例`
    else if (x?.type === 'ar') el.textContent = `${stats.get(x).tests.length} 用例`
  }
  function place(li,code,hostCode) {
    const hostLi = locations.get(hostCode)?.closest('li')
    if (!hostLi) return false
    let ul = hostLi.lastElementChild
    if (ul.tagName !== 'UL') {
      ul = document.createElement('ul')
      hostLi.append(ul)
      hostLi.firstElementChild.insertAdjacentHTML('beforeend',button('toggle','',index.get(hostCode),'minus','sc-toggle',false,`aria-expanded="true" aria-label="切换 ${safe(hostCode)} 下级"`))
    }
    const order = new Map(s.items.map((x,i)=>[x.code,i])), at = order.get(code)
    ul.insertBefore(li,[...ul.children].find(c=>order.get(c.querySelector('.sc-title')?.dataset.code) > at) || null)
    return true
  }
  function moveNode(code,oldGroup) {
    const t = index.get(code), title = locations.get(code), li = title?.closest('li')
    if (!t || !li) return false
    const hostCode = hostOf(t), oldUl = li.parentElement, oldLi = oldUl.closest('li')
    if (!oldLi) return false
    if (hostCode !== oldLi.firstElementChild.querySelector('.sc-title').dataset.code) {
      if (!place(li,code,hostCode)) return false
      if (!oldUl.children.length) {
        oldUl.remove()
        oldLi.firstElementChild.querySelector('.sc-toggle')?.remove()
      }
    }
    refreshInfo(oldGroup)
    refreshInfo(hostCode)
    return true
  }
  function addRow(x) {
    const panelEl = [...root.querySelectorAll('details[data-ar]')].find(d=>d.dataset.ar === x.parent), body = panelEl?.querySelector('tbody')
    if (!body) return false
    const order = new Map(s.items.map((k,i)=>[k.code,i])), at = order.get(x.code)
    const next = [...body.querySelectorAll('tr[data-case]')].find(r=>order.get(r.dataset.case) > at)
    const tpl = document.createElement('template')
    tpl.innerHTML = row(x)
    const tr = tpl.content.firstElementChild
    body.insertBefore(tr,next || null)
    locations.set(x.code,tr.querySelector('.sc-link'))
    const ar = index.get(x.parent), st = stats.get(ar)
    panelEl.querySelector('summary small').textContent = `${st.tests.length} 用例 · AC ${st.count}/${st.ac.length}`
    return true
  }
  function addNode(code) {
    const x = index.get(code)
    if (x && !tree && x.type === 'case') return addRow(x)
    if (!x || !tree) return false
    const hostCode = x.type === 'group' ? x.parent : hostOf(x), li = buildLi(x,0)
    if (!place(li,code,hostCode)) return false
    locations.set(code,li.querySelector('.sc-title'))
    refreshInfo(hostCode)
    refreshInfo(x.parent)
    return true
  }
  function nextCaseCode() {
    let max = 0, width = 3
    const taken = new Set()
    for (const x of index.values()) {
      taken.add(x.code.normalize().toUpperCase())
      const m = x.type === 'case' && /^TC-(\d+)$/i.exec(x.code)
      if (m) { max = Math.max(max,+m[1]); width = Math.max(width,m[1].length) }
    }
    let n = max + 1, code
    do code = `TC-${String(n++).padStart(width,'0')}`; while (taken.has(code))
    return code
  }
  function nextGroupTitle(a) {
    const used = new Set(groupsOf(a).map(g=>g.title))
    let title = '新分组', n = 1
    while (used.has(title)) title = `新分组 ${++n}`
    return title
  }
  function showNew(item,a) {
    target = item.type === 'case' ? index.get(item.code) : a
    selCode = item.code
    for (let x = item; x; x = index.get(x.parent)) folded.delete(x.code)
    if (!addNode(item.code)) fillBody(true)
    mark(item.code)
    refreshHead()
    reveal(item.code)
  }
  function addGroup(a) {
    if (readonly || !a) return
    const code = nextGroupCode(), title = nextGroupTitle(a)
    s.items = sortItems([...s.items,{...blank(),id:`tmp-${code}`,type:'group',code,title,parent:a.code,group:'',path:`${dirOf(a)}/cases/groups/${code}.json`}])
    reindex()
    showNew(index.get(code),a)
    commit(()=>({op:'upsert',item:{type:'group',code,title,parent:a.code}}))
    if (tree) startRename(code)
    else setPanel({kind:'group',code})
  }
  function addCase(a,groupCode='') {
    if (readonly || !a) return
    const code = nextCaseCode(), group = groupCode
    s.items = sortItems([...s.items,{...blank(),id:`tmp-${code}`,type:'case',code,title:'新用例',parent:a.code,group,parentCase:'',attachments:[],steps:'待补充',expected:'待补充',path:`${dirOf(a)}/cases/${code}.json`}])
    reindex()
    showNew(index.get(code),a)
    setPanel({kind:'view',code})
    commit(()=>({op:'upsert',item:{type:'case',code,title:'新用例',parent:a.code,group,steps:'待补充',expected:'待补充'}}))
  }
  function renameGroup(g,title) {
    const code = g.code
    if (title === index.get(code)?.title) return
    patchLocal(code,{title})
    reindex()
    fillBody(true)
    refreshSide()
    commit(()=>{ const id = idOf(code); return id && {op:'upsert',item:{id,type:'group',title}} })
  }
  function startRename(code) {
    const title = locations.get(code), g = index.get(code)
    if (readonly || !title || g?.type !== 'group' || !title.classList.contains('sc-title')) return
    const node = title.parentElement
    if (node.querySelector('.sc-rename')) return
    const input = document.createElement('input')
    input.className = 'sc-rename'
    input.value = g.title
    input.maxLength = 80
    input.setAttribute('aria-label','分组名称，Enter 保存，Esc 取消')
    node.append(input)
    input.focus()
    input.select()
    let done = false
    const finish = save => {
      if (done) return
      done = true
      const v = input.value.trim()
      const focused = document.activeElement === input
      input.remove()
      if (focused) title.focus({preventScroll:true})
      if (save && v && index.get(code)) renameGroup(index.get(code),v)
    }
    input.onkeydown = e => {
      e.stopPropagation()
      if (e.key === 'Enter') { e.preventDefault(); finish(true) }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
    }
    input.onblur = () => finish(true)
    input.onclick = input.ondblclick = e => e.stopPropagation()
  }
  function removeLocal(x) {
    const gone = new Set([x.code])
    if (x.type === 'case') for (const r of history(x)) gone.add(r.code)
    s.items = s.items.filter(i=>!gone.has(i.code)).map(i=>x.type === 'group' && i.type === 'case' && i.parent === x.parent && i.group === x.code ? {...i,group:''} : i)
  }
  function pick() {
    const x = index.get(selCode)
    if (x?.type === 'ar') return {a:x,g:''}
    if (x?.type === 'group') return {a:index.get(x.parent),g:x.code}
    if (x?.type === 'case') return {a:index.get(x.parent),g:groupOf(x)?.code || ''}
    const visible = visibleArs()
    return visible.length === 1 ? {a:visible[0],g:''} : null
  }

  let menu
  const closeMenu = () => { menu?.remove(); menu = null }
  const outside = e => {
    if (!root.isConnected) { window.removeEventListener('pointerdown',outside,true); return }
    if (menu && !menu.contains(e.target)) closeMenu()
  }
  window.addEventListener('pointerdown',outside,true)
  root.addEventListener('keydown',e=>{ if (e.key === 'Escape' && menu) { closeMenu(); e.stopPropagation() } })
  root.addEventListener('contextmenu',e=>{
    const node = e.target.closest('.sc-node')
    const x = index.get(node?.querySelector('.sc-title')?.dataset.code)
    if (!x) return
    e.preventDefault()
    closeMenu()
    const need = ['project','ir','sr','ar'].includes(x.type)
    const items = [
      need && button('enter',x.type === 'project' ? '进入项目' : '进入需求',x,'doc'),
      !readonly && x.type === 'ar' && button('newgroup','加分组',x,'folder'),
      !readonly && x.type === 'ar' && button('new','加用例',x,'add'),
      x.type === 'ar' && button('docs','需求文档',x,'doc'),
      !readonly && x.type === 'group' && button('rename','重命名',x,'edit'),
      !readonly && x.type === 'group' && button('newin','加用例',x,'add'),
      !readonly && x.type === 'group' && button('delgroup','删除分组',x,'trash','sc-danger'),
      x.type === 'case' && button('show','查看详情',x,'doc'),
      !readonly && x.type === 'case' && button('delcase','删除用例',x,'trash','sc-danger')
    ].filter(Boolean)
    if (!items.length) return
    menu = document.createElement('div')
    menu.className = 'sc-menu'
    menu.setAttribute('role','menu')
    menu.innerHTML = items.join('')
    root.append(menu)
    const box = menu.getBoundingClientRect()
    menu.style.left = Math.max(4,Math.min(e.clientX,innerWidth - box.width - 4)) + 'px'
    menu.style.top = Math.max(4,Math.min(e.clientY,innerHeight - box.height - 4)) + 'px'
    menu.querySelector('button')?.focus()
  })
  root.addEventListener('dblclick',e=>{
    const title = e.target.closest('.sc-title')
    const x = index.get(title?.dataset.code)
    if (!x) return
    if (x.type === 'group') return startRename(x.code)
    const btn = title.parentElement.querySelector('.sc-toggle')
    if (btn && x.type !== 'case') toggle(btn,btn.getAttribute('aria-expanded') !== 'true')
  })

  function modal(title,content,submit) {
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-label',title)
    dialog.innerHTML = `<form><header class="sc-tools"><h2>${safe(title)}</h2>${button('close','关闭',null,'close')}</header>
      <div class="sc-body">${content}</div><footer class="sc-tools"><div role="alert"></div>${submit?`<button type="submit" class="sc-primary">${icon('check')}保存</button>`:''}</footer></form>`
    root.append(dialog)
    dialog.onclose = () => dialog.remove()
    const form = dialog.querySelector('form')
    dialog.oncancel = e => { if (form.inert) e.preventDefault() }
    wireForm(form,submit)
    dialog.showModal()
    return dialog
  }
  function wireForm(form,submit) {
    const save = form.querySelector('[type=submit]')
    form.onsubmit = async e => {
      e.preventDefault()
      if (!submit || readonly || form.inert) return
      const data = new FormData(form)
      form.inert = true
      if (save) { save.dataset.label = save.textContent; save.textContent = '保存中…' }
      const alert = form.querySelector('[role=alert]')
      if (alert) alert.textContent = ''
      try { await submit(data) }
      catch (err) { feedback(err) }
      finally { form.inert = false; if (save) save.innerHTML = icon('check')+'保存' }
    }
  }
  const field = (label,key,value='',rows=0,required=false) => `<label>${label}${required?' *':''}${rows ? `<textarea name="${key}" rows="${rows}" ${required?'required':''}>${safe(value)}</textarea>` : `<input name="${key}" value="${safe(value)}" ${required?'required':''} ${key==='title'?'autofocus':''}>`}</label>`
  const steps = t => field('操作步骤','steps',t.steps,4,true)+field('预期结果','expected',t.expected,3,true)
  function snapshotState(focus,extra={}) {
    return {root:s.root,branch:s.branch,code:ctx.code,tree,scope:scope?.code,target:focus?.code,folded,...extra}
  }
  async function preserve(data,focus,extra={}) {
    await drain()
    if (data.item?.id && data.item.code) data.item.id = idOf(data.item.code) ?? data.item.id
    const next = snapshotState(focus,extra)
    restoring = next
    try { await ctx.save(data) }
    catch (err) { if (restoring === next) restoring = null; throw err }
    if (restoring === next) setTimeout(()=>{ if (restoring === next) restoring = null },1000)
  }
  async function upsert(item,focus,pending) {
    if (!item.title.trim() || !item.steps.trim() || !item.expected.trim()) throw Error('标题、操作步骤和预期结果不能为空')
    const data = {op:'upsert',item}
    if (pending) data.uploads = await Promise.all(pending.map(encode))
    const previous = focus.type === 'ar' ? new Set(stats.get(index.get(focus.code))?.tests.map(t=>t.code)) : null
    await preserve(data,focus,{previous})
  }
  function record(t) {
    modal(`记录执行 · ${name(t)}`,field('标题','title',`${t.title} · ${new Date().toLocaleString()}`,0,true)+steps(t)+
      `<label>结果<select name="result" required>${Object.entries(results).map(([v,l])=>option(v,l)).join('')}</select></label>`+
      field('执行证据 / 说明','evidence','',5),data=>upsert({...Object.fromEntries(data),type:'run',parent:t.code},t))
  }
  function attachments(t) {
    return files(t).map(f=>`<div class="sc-file">${icon('doc')}<span>${safe(f.name)}</span><small>${size(f.size)}</small>${button('download','下载',t,'download','',false,`data-id="${safe(f.id)}"`)}</div>`).join('')
  }
  async function download(t,btn) {
    btn.disabled = true
    btn.textContent = '读取中…'
    try {
      const {name,base64} = await ctx.api('attachment',{code:t.code,id:btn.dataset.id})
      if (!name || typeof base64 !== 'string') throw Error('附件数据无效')
      const raw = atob(base64), bytes = new Uint8Array(raw.length)
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
      const url = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
      const link = document.createElement('a')
      link.href = url
      link.download = name
      btn.after(link)
      link.click()
      link.remove()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
    } finally { btn.disabled = false; btn.innerHTML = icon('download')+'下载' }
  }
  function queueFiles(container,pending) {
    const drop = container.querySelector('.sc-drop'), input = container.querySelector('[type=file]')
    const queue = container.querySelector('.sc-queue'), status = container.querySelector('.sc-status')
    const alert = container.querySelector('[role=alert]')
    const total = items => items.reduce((n,file)=>n+file.size,0)
    function update() {
      if (alert) alert.textContent = ''
      status.textContent = `待上传 ${pending.length} 个 · ${size(total(pending))} / 8 MiB`
      queue.innerHTML = pending.map((file,i)=>`<div class="sc-file">${icon('doc')}<span>${safe(file.name)}</span><small>${size(file.size)}</small><button type="button" data-remove="${i}" aria-label="移除 ${safe(file.name)}">${icon('close')}移除</button></div>`).join('')
    }
    function add(chosen) {
      if (container.querySelector('form').inert || !chosen.length) return
      const batch = [...pending,...chosen]
      if (batch.length > 32 || total(batch) > limit) {
        if (alert) alert.textContent = '本批未添加。单次最多 32 个文件，合计不超过 8 MiB。'
        return
      }
      pending.push(...chosen)
      update()
    }
    queue.onclick = e => {
      const remove = e.target.closest('[data-remove]')
      if (!remove) return
      const i = Number(remove.dataset.remove)
      pending.splice(i,1)
      update()
      const buttons = queue.querySelectorAll('button')
      ;(buttons[i] || buttons[i-1] || drop).focus()
    }
    input.onchange = () => { add(input.files); input.value = '' }
    drop.onclick = () => input.click()
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('sc-over') }
    drop.ondragleave = () => drop.classList.remove('sc-over')
    drop.ondrop = e => {
      e.preventDefault()
      drop.classList.remove('sc-over')
      add(e.dataTransfer.files)
    }
    update()
  }
  function nextGroupCode() {
    let max = 0
    for (const x of index.values()) {
      const m = x.type === 'group' && /^G(\d+)$/i.exec(x.code)
      if (m) max = Math.max(max,+m[1])
    }
    let code = `G${max + 1}`, n = max + 1
    while (index.has(code)) code = `G${++n}`
    return code
  }
  function caseFormHtml(a,t,parentCase,presetGroup) {
    const {tests,ac} = stats.get(a)
    const excluded = new Set(), stack = [t]
    while (stack.length) {
      const current = stack.pop()
      if (!current || excluded.has(current)) continue
      excluded.add(current)
      for (const child of below(current)) if (child.type === 'case') stack.push(child)
    }
    const parents = tests.filter(x=>!excluded.has(x) && !invalid.has(x))
    const choices = option('','无（直接归属 AR）',parentCase)+parents.map(x=>option(x.code,name(x),parentCase)).join('')
    const groups = groupsOf(a)
    const gv = t.group ?? presetGroup ?? ''
    const groupChoices = option('','未分组',gv)+groups.map(g=>option(g.code,`${g.code} · ${g.title}`,gv)).join('')
    const checks = ac.map(c=>`<label class="sc-check"><input type="checkbox" name="acIds" value="${safe(c.code)}" ${list(t.acIds).includes(c.code)?'checked':''}>${safe(name(c))}</label>`).join('')
    return {parents,html:
      field('标题','title',t.title,0,true)+
      `<div class="sc-pair">${field('模块','module',t.module)}${field('状态','status',t.status)}</div>`+
      `<div class="sc-pair"><label>上级用例<select name="parentCase">${choices}</select></label><label>分组<select name="group">${groupChoices}</select></label></div>`+
      (invalid.has(t)?'<small>原上级关系异常，请重新选择或留空。</small>':'')+
      (checks?`<fieldset><legend>覆盖验收条件</legend>${checks}</fieldset>`:'')+steps(t)+field('示例','example',t.example,3)+
      `<section><h3>示例附件</h3>${attachments(t)}<input type="file" multiple hidden>
      <button type="button" class="sc-drop">${icon('upload')}拖放文件到此处，或点击选择多个文件</button>
      <small>每次最多 32 个，保存后追加，不替换已有附件。</small><div class="sc-status" role="status"></div><div class="sc-queue"></div></section>`}
  }
  function editCase(a,t={},parentCase=t.parentCase || '',presetGroup='') {
    if (!a) return
    panelMemory = {root:s.root,branch:s.branch,panel:{kind:'edit',ar:a.code,caseCode:t.code || '',parentCase,presetGroup}}
    panel = panelMemory.panel
    paintSide()
  }
  function editCaseSubmit(a,t,parents,pending) {
    return data => {
      const parentCase = data.get('parentCase')
      if (parentCase !== '' && !parents.some(x=>x.code === parentCase)) throw Error('请选择同一 AR 下的非自身、非下级用例')
      const group = data.get('group') || ''
      if (group && !groupsOf(a).some(g=>g.code === group)) throw Error('请选择同一 AR 下的分组')
      const item = {...(t.code ? {id:t.id,code:t.code} : {}),...Object.fromEntries(data),type:'case',parent:a.code,parentCase,group,acIds:data.getAll('acIds')}
      panelMemory = {root:s.root,branch:s.branch,panel:t.code ? {kind:'view',code:t.code} : null}
      return upsert(item,t.code?t:a,pending)
    }
  }
  async function removeItem(x) {
    const runs = x.type === 'case' ? history(x).length : 0
    const msg = x.type === 'group'
      ? `确定删除分组「${name(x)}」？组内用例将移回未分组。`
      : `确定删除用例「${name(x)}」？附件将一并删除，且不可撤销。${runs ? `\n注意：该用例有 ${runs} 条执行记录。` : ''}`
    if (x.type === 'case' && below(x).some(c=>c.type === 'case')) throw Error('该用例有下级用例，请先删除或调整下级用例')
    if (!window.confirm(msg)) return
    const code = x.code
    if (panel?.code === code || panel?.caseCode === code) { panel = null; panelMemory = {root:s.root,branch:s.branch,panel:null} }
    if (selCode === code) selCode = x.parent
    removeLocal(x)
    reindex()
    fillBody(true)
    refreshHead()
    if (panel) refreshSide()
    else paintSide()
    commit(()=>({op:'delete',code}))
  }

  // ---- sidebar ----
  const SIDE_KEY = 'specflow-side-w'
  const savedSideW = +localStorage.getItem(SIDE_KEY)
  if (savedSideW) root.style.setProperty('--sc-side-w', Math.min(640, Math.max(280, savedSideW)) + 'px')
  function wireSideGrip(side) {
    if (!side || side.querySelector(':scope > .sc-grip')) return
    const grip = document.createElement('div')
    grip.className = 'sc-grip'
    grip.title = '拖动调整侧边栏宽度，双击恢复默认'
    grip.setAttribute('role', 'separator')
    grip.setAttribute('aria-orientation', 'vertical')
    grip.setAttribute('aria-label', '调整侧边栏宽度')
    side.prepend(grip)
    const clamp = w => Math.min(640, Math.max(280, w))
    grip.addEventListener('pointerdown', event => {
      event.preventDefault()
      grip.setPointerCapture(event.pointerId)
      grip.dataset.active = '1'
      const move = e => {
        const width = clamp(Math.round(side.getBoundingClientRect().right - e.clientX))
        root.style.setProperty('--sc-side-w', width + 'px')
        localStorage.setItem(SIDE_KEY, String(width))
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
      localStorage.removeItem(SIDE_KEY)
      root.style.removeProperty('--sc-side-w')
    })
  }
  function paintSide() {
    const side = root.querySelector('.sc-side')
    if (!side) return
    if (!panel) { side.hidden = true; side.innerHTML = ''; wireSideGrip(side); return }
    side.hidden = false
    const closeBtn = button('closepanel','关闭',null,'close','',false,'aria-label="关闭侧边栏"')
    if (panel.kind === 'view') {
      const t = index.get(panel.code)
      if (!t || t.type !== 'case') { side.hidden = true; side.innerHTML=''; wireSideGrip(side); return }
      const g = groupOf(t)
      const a = owner(t)
      const groups = groupsOf(a)
      const runs = history(t)
      const moveSelect = readonly ? '' : `<label class="sc-move">移动分组<select data-move="${safe(t.code)}">${option('','未分组',t.group || '')}${groups.map(x=>option(x.code,`${x.code} · ${x.title}`,t.group || '')).join('')}</select></label>`
      const runRows = runs.length ? `<table class="sc-runs"><thead><tr><th>执行</th><th>结果</th><th>证据</th></tr></thead><tbody>${runs.map(r=>
        `<tr><td>${safe(name(r))}</td><td><span class="sc-tag" data-result="${safe(r.result)}">${safe(results[r.result] || r.result)}</span></td><td class="sc-proof">${safe(r.evidence || '—')}</td></tr>`).join('')}</tbody></table>` : '<small>暂无执行记录</small>'
      side.innerHTML = `<header class="sc-tools"><h2>${safe(name(t))}</h2><span class="sc-fill"></span>${closeBtn}</header>
        <div class="sc-body">
          <div class="sc-tools"><span class="sc-tag">${safe(t.status || '无状态')}</span><span class="sc-tag">${safe(t.module || '未设模块')}</span>${warn(t)}</div>
          ${text('所属 AR',name(a))}
          <section><h3>分组</h3><pre>${safe(g ? `${g.code} · ${g.title}` : '未分组')}</pre>${moveSelect}</section>
          ${text('上级用例',t.parentCase || '无')}
          ${text('操作步骤',t.steps)}
          ${text('预期结果',t.expected)}
          ${text('覆盖验收条件',list(t.acIds).join('、'))}
          ${text('示例',t.example)}
          <section><h3>附件</h3>${attachments(t) || '<small>暂无附件</small>'}</section>
          <section><h3>执行记录（${runs.length}）</h3>${runRows}</section>
          <div class="sc-tools sc-side-actions">
            ${button('edit','编辑',t,'edit','sc-primary',readonly)}
            ${button('record','记录执行',t,'run','',readonly)}
            ${button('child','新建子用例',t,'add','',readonly || invalid.has(t))}
            ${copy(t)}
            ${button('locate','定位表格',t,'table')}
            ${button('delcase','删除',t,'trash','sc-danger',readonly)}
          </div>
        </div>`
      const move = side.querySelector('[data-move]')
      if (move) move.onchange = () => {
        try { moveToGroup(t,move.value) }
        catch (err) { feedback(err) }
      }
      wireSideGrip(side)
      return
    }
    if (panel.kind === 'need') {
      const x = index.get(panel.code)
      if (!x) { side.hidden = true; side.innerHTML=''; wireSideGrip(side); return }
      const isAR = x.type === 'ar', st = isAR ? stats.get(x) : null
      const doc = isAR ? (s.files?.[`${dirOf(x)}/requirement.md`] || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/,'').replace(/^#+\s.*$/gm,'').replace(/\s*\n\s*/g,'\n').trim() : ''
      const gs = isAR ? groupsOf(x) : []
      const kids = below(x).filter(c=>c.type !== 'run')
      const tags = isAR ? st.ac.map(c=>`<span class="sc-tag ${st.covered.has(c.code)?'':'sc-gap'}" title="${safe(c.title)}">${safe(c.code)} · ${st.covered.has(c.code)?'已覆盖':'未覆盖'}</span>`).join(' ') : ''
      side.innerHTML = `<header class="sc-tools"><h2>${safe(name(x))}</h2><span class="sc-fill"></span>${closeBtn}</header>
        <div class="sc-body">
          <div class="sc-tools"><span class="sc-tag">${types[x.type]}</span>${x.status ? `<span class="sc-tag">${safe(x.status)}</span>` : ''}${isAR ? `<span class="sc-tag">${st.tests.length} 用例</span><span class="sc-tag">${gs.length} 分组</span><span class="sc-tag">AC ${st.count}/${st.ac.length}</span>` : `<span class="sc-tag">${kids.length} 下级</span>`}</div>
          ${isAR ? text('需求摘要',doc.length > 360 ? doc.slice(0,360) + '…' : doc) : ''}
          ${isAR ? `<section><h3>验收条件</h3>${tags || '<small>暂无验收条件</small>'}</section>` : ''}
          ${isAR && gs.length ? `<section><h3>分组</h3>${gs.map(g=>`<div class="sc-file">${icon('folder')}<span>${safe(name(g))}</span><small>${below(g).filter(c=>c.type === 'case').length} 用例</small></div>`).join('')}</section>` : ''}
          <div class="sc-tools sc-side-actions">
            ${button('enter',x.type === 'project' ? '进入项目' : '进入需求',x,'doc','sc-primary')}
            ${isAR ? button('newgroup','加分组',x,'folder','',readonly) + button('new','加用例',x,'add','',readonly) + button('docs','需求文档',x,'doc') + button('locate','定位表格',x,'table') : ''}
          </div>
        </div>`
      wireSideGrip(side)
      return
    }
    if (panel.kind === 'edit') {
      const a = index.get(panel.ar)
      if (!a) { side.hidden = true; side.innerHTML=''; wireSideGrip(side); return }
      const t = panel.caseCode ? index.get(panel.caseCode) : {}
      if (panel.caseCode && !t) { side.hidden = true; side.innerHTML=''; wireSideGrip(side); return }
      const pending = []
      const {parents,html} = caseFormHtml(a,t,panel.parentCase || '',panel.presetGroup || '')
      side.innerHTML = `<form><header class="sc-tools"><h2>${safe(`${t.code?'编辑':'新建'}用例 · ${name(a)}`)}</h2><span class="sc-fill"></span>${closeBtn}</header>
        <div class="sc-body">${html}</div>
        <footer class="sc-tools"><div role="alert"></div><button type="submit" class="sc-primary">${icon('check')}保存</button></footer></form>`
      wireForm(side.querySelector('form'),async data=>{
        await editCaseSubmit(a,t,parents,pending)(data)
      })
      queueFiles(side,pending)
      wireSideGrip(side)
      return
    }
    if (panel.kind === 'group') {
      const g = index.get(panel.code)
      const a = index.get(g?.parent)
      if (!a || !g) { side.hidden = true; side.innerHTML=''; wireSideGrip(side); return }
      const members = below(g).filter(x=>x.type === 'case')
      side.innerHTML = `<form><header class="sc-tools"><h2>${safe(`分组 · ${name(g)}`)}</h2><span class="sc-fill"></span>${closeBtn}</header>
        <div class="sc-body">
          ${field('分组名称','title',g.title,0,true)}
          <section><h3>组内用例（${members.length}）</h3>${members.length ? members.map(x=>`<div class="sc-file">${icon('doc')}<span>${safe(name(x))}</span></div>`).join('') : '<small>暂无用例，可拖动用例到分组节点或在用例详情中选择分组</small>'}</section>
        </div>
        <footer class="sc-tools"><div role="alert"></div>
          ${readonly ? '' : button('newin','新建组内用例',g,'add') + button('delgroup','删除分组',g,'trash','sc-danger')}
          <button type="submit" class="sc-primary">${icon('check')}保存</button></footer></form>`
      wireForm(side.querySelector('form'),async data=>{
        const title = (data.get('title') || '').trim()
        if (!title) throw Error('分组名称不能为空')
        renameGroup(g,title)
      })
      wireSideGrip(side)
      return
    }
    side.hidden = true
    side.innerHTML = ''
    wireSideGrip(side)
  }

  root.addEventListener('click',async e=>{
    const btn = e.target.closest('[data-action]')
    if (!btn || btn.disabled) return
    const action = btn.dataset.action, x = index.get(btn.dataset.code)
    const dialog = btn.closest('dialog')
    closeMenu()
    try {
      if (action === 'close') return dialog.close()
      if (action === 'closepanel') return setPanel(null)
      if (action === 'copy') {
        const sep = s.root.includes('\\') ? '\\' : '/'
        return await ctx.copy(s.root.replace(/[\\/]+$/,'')+sep+x.path.replaceAll('/',sep))
      }
      if (action === 'download') return await download(x,btn)
      if (action === 'history') {
        const open = btn.getAttribute('aria-expanded') !== 'true'
        btn.setAttribute('aria-expanded',String(open))
        let tr = btn.closest('tr').nextElementSibling
        while (tr?.classList.contains('sc-run')) { tr.hidden = !open; tr = tr.nextElementSibling }
        return
      }
      if (action === 'show' || action === 'example') return setPanel({kind:'view',code:x.code})
      if (action === 'toggle') return toggle(btn,btn.getAttribute('aria-expanded')!=='true')
      if (action === 'expand' || action === 'fold') {
        for (const b of root.querySelectorAll('.sc-toggle')) toggle(b,action==='expand')
        for (const d of root.querySelectorAll('details')) d.open = action==='expand'
        return
      }
      if (action === 'node') {
        if (x.type === 'case') return setPanel({kind:'view',code:x.code})
        if (x.type === 'group') return setPanel({kind:'group',code:x.code})
        return setPanel({kind:'need',code:x.code})
      }
      if (action === 'enter') return ctx.go(x.type==='project'?'projects':'needs',x.code)
      if (action === 'docs') return ctx.go('docs',x.code)
      dialog?.close()
      if (action === 'new') return addCase(x)
      if (action === 'newin') return addCase(index.get(x.parent),x.code)
      if (action === 'newgroup') return addGroup(x)
      if (action === 'tbgroup' || action === 'tbcase') {
        const at = pick()
        if (!at?.a) return ctx.toast('请先选择一个需求或分组')
        return action === 'tbgroup' ? addGroup(at.a) : addCase(at.a,at.g)
      }
      if (action === 'rename') return startRename(x.code)
      if (action === 'delgroup' || action === 'delcase') return await removeItem(x)
      if (action === 'edit') return editCase(owner(x),x)
      if (action === 'child') return editCase(owner(x),{},x.code)
      if (action === 'record') return record(x)
      if (action === 'map' || action === 'locate') {
        target = x
        tree = action === 'map'
        folded.clear()
        return paint('node')
      }
      if (action === 'tree' || action === 'table') {
        if (tree === (action==='tree')) return
        tree = !tree
        folded.clear()
        paint('mode')
      }
    } catch (err) { feedback(err) }
  })
  root.addEventListener('change',e=>{
    const filter = e.target.closest('[data-filter]')
    if (!filter) return
    const panelEl = filter.closest('[data-ar]')
    const v = filter.value
    for (const tr of panelEl.querySelectorAll('tr[data-case]')) {
      const match = !v || (v === '__none' ? !tr.dataset.group : tr.dataset.group === v)
      tr.hidden = !match
      if (!match) {
        let next = tr.nextElementSibling
        while (next?.classList.contains('sc-run')) { next.hidden = true; next = next.nextElementSibling }
      }
    }
  })
  paint()
}
