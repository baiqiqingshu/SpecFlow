import {codeTitle, confirmDialog, dialogOpen} from './ui.mjs'

const results = {passed:'通过', failed:'失败', blocked:'阻塞'}
const types = {project:'项目', ir:'IR', sr:'SR', ar:'AR', case:'用例', group:'分组'}
const limit = 8 * 1024 * 1024
const list = value => Array.isArray(value) ? value : []
const nat = (a,b) => String(a).localeCompare(String(b),'zh',{numeric:true})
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
  // 分组树：group.group 缺失、指向不存在/跨 AR 的分组、或构成环时，一律按顶层处理
  const rawUp = g => {
    const p = g.group ? index.get(g.group) : null
    return p?.type === 'group' && p !== g && p.parent === g.parent ? p : null
  }
  const gUp = new Map()
  for (const g of ofType('group')) {
    let c = rawUp(g)
    const seen = new Set()
    while (c && c !== g && !seen.has(c)) { seen.add(c); c = rawUp(c) }
    gUp.set(g, c === g ? null : rawUp(g))
  }
  const isUnder = (code,ancestor) => {
    for (let g = index.get(code); g?.type === 'group'; g = gUp.get(g)) if (g.code === ancestor) return true
    return false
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
    } else if (x.type === 'group') p = gUp.get(x) || owner
    if (!children.has(p)) children.set(p,[])
    children.get(p).push(x)
  }
  const rank = {group:0, case:1}
  for (const arr of children.values()) arr.sort((a,b)=>(rank[a.type] ?? 2)-(rank[b.type] ?? 2) || (a.type === 'run' ? 0 : nat(a.code,b.code)))
  const below = x => children.get(x) || []
  const history = t => below(t).filter(x=>x.type === 'run')
  const irOf = a => parent(parent(a,'sr'),'ir')
  const groupsOf = a => [...index.values()].filter(x=>x.type === 'group' && x.parent === a?.code).sort((a,b)=>nat(a.code,b.code))
  const subs = new Map(), direct = new Map()
  for (const g of ofType('group')) {
    const host = gUp.get(g) || parent(g,'ar')
    if (!host) continue
    if (!subs.has(host)) subs.set(host,[])
    subs.get(host).push(g)
  }
  for (const t of ofType('case')) {
    const host = groupOf(t) || parent(t,'ar')
    if (!host) continue
    if (!direct.has(host)) direct.set(host,[])
    direct.get(host).push(t)
  }
  for (const arr of [...subs.values(),...direct.values()]) arr.sort((a,b)=>nat(a.code,b.code))
  const subgroups = x => subs.get(x) || []
  const casesIn = x => direct.get(x) || []
  const memo = new Map()
  const rollup = g => {
    if (memo.has(g)) return memo.get(g)
    const r = {groups:0, cases:casesIn(g).length}
    for (const k of subgroups(g)) { const m = rollup(k); r.groups += 1 + m.groups; r.cases += m.cases }
    memo.set(g,r)
    return r
  }
  const groupTree = a => {
    const out = []
    const walk = (x,depth) => { for (const g of subgroups(x)) { out.push({g,depth}); walk(g,depth+1) } }
    walk(a,0)
    return out
  }
  const gpath = g => {
    const names = []
    for (let x = g; x; x = gUp.get(x)) names.unshift(x.title || x.code)
    return names.join(' › ')
  }
  return {index,ars,stats,invalid,skipped,below,history,irOf,irs:ofType('ir'),projects:ofType('project'),groupsOf,groupOf,subgroups,casesIn,rollup,groupTree,gUp,isUnder,gpath}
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
  let {index,ars,stats,invalid,skipped,below,history,irOf,irs,projects,groupsOf,groupOf,subgroups,casesIn,rollup,groupTree,gUp,isUnder,gpath} = indexCases(s.items)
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
  let deleting = false
  function reindex() {
    ;({index,ars,stats,invalid,skipped,below,history,irOf,irs,projects,groupsOf,groupOf,subgroups,casesIn,rollup,groupTree,gUp,isUnder,gpath} = indexCases(s.items))
    if (target) target = index.get(target.code) || null
    if (scope) scope = index.get(scope.code)
  }
  const gOptions = (a,value,skip) => groupTree(a).filter(({g})=>!skip || (g !== skip && !isUnder(g.code,skip.code))).map(({g,depth})=>option(g.code,`${'  '.repeat(depth)}${depth?'└ ':''}${g.code} · ${g.title}`,value)).join('')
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

  const moreBtn = (x,cls='') => button('menu','⋯',x,'',cls,false,'aria-label="更多操作（含移动到…）" aria-haspopup="menu" title="更多操作"')
  function row(t,depth=0,anc=[]) {
    const runs = history(t), count = files(t).length
    const g = groupOf(t)
    const records = runs.map(r=>`<tr class="sc-run" hidden><td colspan="2">${codeTitle(r.code,r.title)}</td><td><span class="sc-tag" data-result="${safe(r.result)}">${safe(results[r.result] || r.result)}</span></td><td class="sc-proof">${safe(r.evidence || '—')}</td><td>${copy(r)}</td></tr>`).join('')
    return `<tr data-case="${safe(t.code)}" data-group="${safe(g?.code || '')}" data-anc="${safe(anc.join(' '))}" ${readonly?'':`draggable="true" data-drag="${safe(t.code)}"`}><td style="--d:${depth}" class="sc-indent"><button type="button" data-action="show" data-code="${safe(t.code)}" class="sc-link" title="查看用例详情">${codeTitle(t.code,t.title)}</button>${warn(t)}${t.parentCase ? `<small>上级 · ${safe(t.parentCase)}</small>` : ''}</td>
      <td>${safe(g ? gpath(g) : '—')}</td><td>${safe(t.module || '—')}</td><td>${safe(list(t.acIds).join('、') || '—')}</td>
      <td>${button('history',`执行 ${runs.length} 条`,t,'','',!runs.length,'aria-expanded="false"')}</td>
      <td><div class="sc-tools">${button('example',count ? `示例 · ${count} 附件` : '示例',t,'doc')}${controls(t,true)}${readonly?'':moreBtn(t)}</div></td></tr>${records}`
  }
  function groupRow(g,depth,anc) {
    const r = rollup(g), open = !folded.has(g.code), hasKids = r.groups + r.cases > 0
    const toggle = hasKids ? button('toggle','',g,open?'minus':'add','sc-toggle sc-gtoggle',false,`aria-expanded="${open}" aria-label="切换 ${safe(g.code)} 下级"`) : '<span class="sc-gtoggle sc-gspacer"></span>'
    const tools = readonly ? '' : button('newsub','子分组',g,'folder','',false,'aria-label="新建子分组" title="新建子分组"') + button('newin','新建用例',g,'add','',false,'aria-label="在此分组新建用例"') + moreBtn(g)
    return `<tr class="sc-grow" data-gcode="${safe(g.code)}" data-group-row="1" data-anc="${safe(anc.join(' '))}" ${readonly?'':`draggable="true" data-drag="${safe(g.code)}"`}><td colspan="5" style="--d:${depth}" class="sc-indent">${toggle}<button type="button" class="sc-gname" data-action="node" data-code="${safe(g.code)}" title="查看分组，拖动可移动到其他分组">${icon('folder')}${codeTitle(g.code,g.title || '未命名')}</button><small class="sc-rollup">${r.groups} 子分组 · ${r.cases} 用例</small></td><td><div class="sc-tools">${tools}</div></td></tr>`
  }
  function tableRows(a) {
    const out = []
    const walk = (host,depth,anc) => {
      const groups = subgroups(host), tests = casesIn(host)
      for (const g of groups) { out.push(groupRow(g,depth,anc)); walk(g,depth+1,[...anc,g.code]) }
      if (host === a && groups.length && tests.length) out.push(`<tr class="sc-ungrouped" data-ungrouped="1" data-ar="${safe(a.code)}"><td colspan="6">未分组 · ${tests.length} 用例<small>（拖到这里可移出分组）</small></td></tr>`)
      for (const t of tests) out.push(row(t,host === a ? 0 : depth,anc))
    }
    walk(a,0,[])
    return out.join('')
  }
  function group(a) {
    const {tests,ac,covered,count} = stats.get(a)
    const tags = ac.map(c=>`<span class="sc-tag ${covered.has(c.code)?'':'sc-gap'}" title="${safe(c.title)}">${safe(c.code)} · ${covered.has(c.code)?'已覆盖':'未覆盖'}</span>`).join('')
    const groups = groupsOf(a)
    return `<details class="sc-panel" data-ar="${safe(a.code)}" ${!target || owner(target)===a ? 'open' : ''}>
      <summary><span class="sc-sum">${codeTitle(a.code,a.title)}<small class="sc-stat">${tests.length} 用例${groups.length ? ` · ${groups.length} 分组` : ''} · AC ${count}/${ac.length}</small></span></summary>
      <div class="sc-tools sc-actions">${tags || '<small>暂无验收条件</small>'}<span class="sc-fill"></span>${button('map','树中定位',a,'tree','',!irOf(a) && scope?.type!=='project')}${button('docs','需求文档',a,'doc')}${button('newgroup','新增分组',a,'folder','',readonly)}${create(a)}</div>
      ${tests.length || groups.length ? `<div class="sc-scroll" tabindex="0" role="region" aria-label="${safe(a.code)} 用例"><table><thead><tr><th>用例 / 标题</th><th>分组</th><th>模块</th><th>覆盖 AC</th><th>执行记录</th><th>操作</th></tr></thead><tbody>${tableRows(a)}</tbody></table></div>` : empty('尚未添加用例')}
    </details>`
  }
  function applyFold(table) {
    let hidden = false, open = false
    for (const tr of table.tBodies[0].rows) {
      if (tr.classList.contains('sc-run')) { tr.hidden = hidden || !open; continue }
      if (tr.dataset.anc !== undefined) hidden = (tr.dataset.anc ? tr.dataset.anc.split(' ') : []).some(c=>folded.has(c))
      else hidden = false
      tr.hidden = hidden
      open = tr.querySelector('[data-action=history]')?.getAttribute('aria-expanded') === 'true'
    }
  }

  const rollupText = g => { const r = rollup(g); return `${r.groups} 子分组 · ${r.cases} 用例` }
  const nodeTip = x => `${name(x)} · ${x.type === 'case' ? '查看用例详情，可拖动到分组' : x.type === 'group' ? '查看分组，双击重命名，可拖动到其他分组' : '查看需求摘要，双击展开或折叠'}`
  function buildLi(x,kids) {
    const isAR = x.type === 'ar', test = x.type === 'case', isGroup = x.type === 'group'
    const li = document.createElement('li')
    const open = !folded.has(x.code)
    const toggle = kids ? button('toggle','',x,open?'minus':'add','sc-toggle',false,`aria-expanded="${open}" aria-label="切换 ${safe(x.code)} 下级"`) : ''
    const count = test ? files(x).length : 0
    const info = isAR ? `${stats.get(x).tests.length} 用例` : isGroup ? rollupText(x) : test ? `${history(x).length} 次执行${count ? ` · ${count} 附件` : ''}` : `${kids} 下级`
    const quick = readonly ? '' : isAR
      ? button('new','',x,'add','sc-quick',false,'aria-label="新建用例" title="新建用例"') + button('newgroup','',x,'folder','sc-quick sc-quick2',false,'aria-label="新增分组" title="新增分组"')
      : isGroup ? `<span class="sc-ops">${button('newsub','',x,'folder','sc-op',false,'aria-label="新建子分组" title="新建子分组"')}${button('newin','',x,'add','sc-op',false,'aria-label="在此分组新建用例" title="在此分组新建用例"')}${moreBtn(x,'sc-op')}</span>`
      : test ? `<span class="sc-ops">${moreBtn(x,'sc-op')}</span>` : ''
    li.innerHTML = `<div class="sc-node" data-kind="${x.type}" data-owner="${safe(isAR ? x.code : x.parent)}"><button type="button" class="sc-title" data-action="node" data-code="${safe(x.code)}" title="${safe(nodeTip(x))}" ${(test || isGroup) && !readonly ? `draggable="true" data-drag="${safe(x.code)}" aria-keyshortcuts="Delete"` : ''}>
      ${codeTitle(x.code,x.title || '未命名',{pre:`<b>${types[x.type]}</b>`})}<small class="sc-info">${info}${warn(x)}</small></button>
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
      return below(x).filter(c=>c.type !== 'run' && (scope.type !== 'project' || c.type === 'case' || c.type === 'group' || linked.has(c)))
    }
    const canvas = document.createElement('div')
    canvas.className = 'sc-canvas'
    canvas.tabIndex = 0
    canvas.setAttribute('role','region')
    canvas.setAttribute('aria-label',`用例思维导图，可用方向键浏览节点${readonly ? '' : '；选中并聚焦用例或分组后可按 Delete 删除'}`)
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
      for (const tr of area.querySelectorAll('[data-gcode]')) locations.set(tr.dataset.gcode,tr.querySelector('.sc-gname'))
      for (const tb of area.querySelectorAll('table')) applyFold(tb)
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
      <span class="sc-fill"></span>${readonly?'':button('tbgroup','加分组',null,'folder','',false,'title="在选中的需求或分组下新建分组"')+button('tbcase','加用例',null,'add','sc-primary',false,'title="在选中的分组或需求下新建用例"')}${button('expand','全部展开',null,'expand')}${button('fold','全部折叠',null,'fold')}</div>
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
    btn.setAttribute('aria-expanded',String(open))
    btn.innerHTML = icon(open?'minus':'add')
    if (open) folded.delete(btn.dataset.code)
    else folded.add(btn.dataset.code)
    const tr = btn.closest('tr')
    if (tr) applyFold(tr.closest('table'))
    else btn.closest('li').lastElementChild.hidden = !open
  }
  root.addEventListener('keydown',e=>{
    const node = e.target.closest('.sc-title')
    if (!node || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Delete') {
      if (e.defaultPrevented || e.shiftKey || e.repeat || e.isComposing || readonly || !s.writable || deleting || menu || drag || dialogOpen()) return
      if (!tree || e.target !== node || document.activeElement !== node || !node.closest('.sc-canvas') || node.closest('[hidden],form,[contenteditable]') || node.dataset.code !== selCode) return
      const x = index.get(selCode)
      if (!x || !['case','group'].includes(x.type)) return
      e.preventDefault()
      removeItem(x,{direct:true}).catch(feedback)
      return
    }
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

  // drag & drop: 用例/分组可拖到任意层级分组、AR 根（含"取消嵌套"浮层）上
  let drag = null, overEl = null, overState = '', hoverTimer = 0, hoverCode = '', bar = null
  const dragItem = () => drag && index.get(drag.code)
  const currentUp = x => x.type === 'group' ? gUp.get(x)?.code || '' : groupOf(x)?.code || ''
  const hintText = {group:'拖到另一个分组上即成为其子分组；拖到「取消嵌套」或 AR 节点变回顶层', case:'拖到任意分组上即移入该分组'}
  function setHint(text,deny=false) {
    const el = bar?.querySelector('.sc-hint')
    if (!el || (el.textContent === text && !!el.dataset.deny === deny)) return
    el.textContent = text
    if (deny) el.dataset.deny = '1'; else delete el.dataset.deny
  }
  function dropCell(t) {
    if (!(t instanceof Element)) return null
    const hit = t.closest('.sc-rootzone, tr[data-case], tr[data-gcode], tr[data-ungrouped], details[data-ar] > summary, details[data-ar] > .sc-actions, li')
    if (!hit) return null
    if (hit.matches('.sc-rootzone,tr[data-ungrouped]')) return {el:hit, ar:hit.dataset.ar, group:'', label:'AR 顶层'}
    if (hit.matches('tr[data-case]')) { const c = index.get(hit.dataset.case); return c && {el:hit, ar:c.parent, group:groupOf(c)?.code || '', label:'该用例所在分组'} }
    if (hit.matches('tr[data-gcode]')) { const g = index.get(hit.dataset.gcode); return g && {el:hit, ar:g.parent, group:g.code, label:`分组「${g.title}」`, hover:g.code} }
    if (hit.matches('summary,.sc-actions')) return {el:hit, ar:hit.parentElement.dataset.ar, group:'', label:'AR 顶层'}
    if (t.tagName === 'UL') return null
    const node = hit.firstElementChild
    if (!node?.classList.contains('sc-node')) return null
    const x = index.get(node.querySelector('.sc-title')?.dataset.code)
    if (x?.type === 'ar') return {el:node, ar:x.code, group:'', label:'AR 顶层'}
    if (x?.type === 'group') return {el:node, ar:x.parent, group:x.code, label:`分组「${x.title}」`, hover:x.code}
    if (x?.type === 'case') return {el:node, ar:x.parent, group:groupOf(x)?.code || '', label:'该用例所在分组'}
    return null
  }
  function resolveDrop(t) {
    const item = dragItem(), d = dropCell(t)
    if (!item || !d || d.ar !== item.parent) return null
    if (item.type === 'group' && d.group && (d.group === item.code || isUnder(d.group,item.code))) return {...d,state:'deny',reason:'不能把分组移入自身或其后代'}
    if (currentUp(item) === d.group && (item.group || '') === d.group) return {...d,state:'same'}
    return {...d,state:'ok'}
  }
  function clearMark() {
    overEl?.classList.remove('sc-over','sc-deny')
    overEl = null
    overState = ''
  }
  function clearHover() { clearTimeout(hoverTimer); hoverTimer = 0; hoverCode = '' }
  function endDrag() {
    drag = null
    clearMark()
    clearHover()
    root.classList.remove('sc-dragging')
    if (bar) { try { bar.hidePopover() } catch {} bar.remove(); bar = null }
  }
  root.addEventListener('dragstart',e=>{
    const node = e.target instanceof Element && e.target.closest('[data-drag]')
    const x = node && !readonly ? index.get(node.dataset.drag) : null
    if (!x || !['case','group'].includes(x.type)) { drag = null; return }
    drag = {code:x.code}
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain',x.code)
    setTimeout(()=>{
      if (!drag || drag.code !== x.code) return
      root.classList.add('sc-dragging')
      bar = document.createElement('div')
      bar.className = 'sc-dragbar'
      bar.setAttribute('popover','manual')
      const nested = currentUp(x) !== ''
      bar.innerHTML = `<div class="sc-hint" role="status"></div>${nested ? `<div class="sc-rootzone" data-ar="${safe(x.parent)}">取消嵌套 · 移到 AR 顶层</div>` : ''}`
      root.append(bar)
      try { bar.showPopover() } catch {}
      setHint(hintText[x.type])
    },0)
  })
  root.addEventListener('dragend',endDrag)
  root.addEventListener('dragover',e=>{
    if (!drag) return
    const d = resolveDrop(e.target)
    const shown = d && d.state !== 'same' ? d : null
    if (shown?.el !== overEl || (shown?.state || '') !== overState) {
      clearMark()
      if (shown) { overEl = shown.el; overState = shown.state; overEl.classList.add(shown.state === 'deny' ? 'sc-deny' : 'sc-over') }
    }
    const item = dragItem()
    if (!shown) setHint(hintText[item?.type] || '')
    else if (shown.state === 'deny') setHint(shown.reason,true)
    else setHint(`松开鼠标：移入${shown.label}`)
    const hover = d?.hover || ''
    if (hover !== hoverCode) {
      clearHover()
      hoverCode = hover
      if (hover && folded.has(hover)) hoverTimer = setTimeout(()=>{
        const b = root.querySelector(`.sc-toggle[data-code="${CSS.escape(hover)}"]`)
        if (b && drag) toggle(b,true)
      },600)
    }
    if (!shown) { e.dataTransfer.dropEffect = 'none'; return }
    e.preventDefault()
    e.dataTransfer.dropEffect = shown.state === 'ok' ? 'move' : 'none'
  })
  root.addEventListener('dragleave',e=>{
    // 目标切换由 dragover 重新计算；仅在指针离开整个用例页时清除高亮
    const r = root.getBoundingClientRect()
    if (e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom) { clearMark(); clearHover() }
  })
  root.addEventListener('drop',e=>{
    if (!drag) return
    const d = resolveDrop(e.target), code = drag.code
    endDrag()
    if (!d || d.state !== 'ok' || readonly) return
    e.preventDefault()
    try { moveItem(index.get(code),d.group) }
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
        const r = await ctx.mutate(data)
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
      // 页面（web/ 每次请求从磁盘读取）比仍在运行的后台进程新时，旧后台会拒绝新功能（如 0.5.x 拒绝分组嵌套），这里直接提示重启
      const stale = /不支持嵌套/.test(err.message) ? '。后台服务版本旧于页面，请重启 SpecFlow 服务后重试' : ''
      ctx.toast(`${err.message}，已还原${stale}`)
      try { Object.assign(sr,await ctx.api('state')) } catch {}
      if (root.isConnected && sr === s) {
        const focused = document.activeElement
        const code = tree && root.contains(focused) && focused.matches('.sc-canvas .sc-title') ? focused.dataset.code : ''
        reindex(); fillBody(true); refreshHead(); refreshSide()
        if (code && !dialogOpen()) focusTree(code)
      }
    })
    return writer.chain
  }
  const drain = () => writer.chain
  function refreshSide() {
    if (!panel || panel.kind === 'edit') return
    if (panel.code && !index.get(panel.code)) { panel = null; panelMemory = {root:s.root,branch:s.branch,panel:null} }
    paintSide()
  }
  function unfoldTo(item) {
    const g = item.type === 'group' ? gUp.get(item) : groupOf(item)
    for (let x = g; x; x = gUp.get(x)) folded.delete(x.code)
    if (item.type === 'group') folded.delete(item.code)
    for (let x = item, n = 0; x && n < 50; x = index.get(x.parent), n++) folded.delete(x.code)
    for (let x = index.get(item.parentCase), n = 0; x && n < 50; x = index.get(x.parentCase), n++) folded.delete(x.code)
  }
  function moveItem(x,to,focus=false) {
    if (!x || readonly) return
    to = to || ''
    if (to) {
      const g = index.get(to)
      if (g?.type !== 'group' || g.parent !== x.parent) throw Error('目标分组不存在或不在同一 AR 下')
      if (x.type === 'group' && (to === x.code || isUnder(to,x.code))) throw Error('不能把分组移入自身或其后代')
    }
    const code = x.code
    if ((index.get(code)?.group || '') === to) return
    patchLocal(code,{group:to})
    reindex()
    const moved = index.get(code)
    if (to) for (let g = index.get(to); g; g = gUp.get(g)) folded.delete(g.code)
    selCode = code
    fillBody(true)
    refreshHead()
    mark(code)
    reveal(code)
    refreshSide()
    if (focus) locations.get(code)?.focus({preventScroll:true})
    const type = moved?.type || x.type
    commit(()=>{ const id = idOf(code); return id && {op:'upsert',item:{id,type,group:to}} })
  }
  // 已占用编号（与后端一致：大小写不敏感、全仓唯一）：已加载条目 + 仓库里已存在但未能加载的用例/分组文件。
  // 只看已加载条目时，新编号可能撞上「编号已存在 / 拒绝覆盖已有文件」，乐观插入的节点会在保存失败后被还原（闪一下就消失）。
  function takenCodes() {
    const taken = new Set([...index.keys()].map(c=>c.normalize().toUpperCase()))
    for (const p of Object.keys(s.files || {})) {
      const m = /\/cases\/(?:groups\/)?([^/]+)\.json$/.exec(p)
      if (m) taken.add(m[1].normalize().toUpperCase())
    }
    return taken
  }
  function nextCaseCode() {
    let max = 0, width = 3
    const taken = takenCodes()
    for (const c of taken) {
      const m = /^TC-(\d+)$/.exec(c)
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
    unfoldTo(item)
    fillBody(true)
    mark(item.code)
    refreshHead()
    reveal(item.code)
  }
  function addGroup(a,up='') {
    if (readonly || !a) return
    if (up && groupsOf(a).every(g=>g.code !== up)) up = ''
    const code = nextGroupCode(), title = nextGroupTitle(a)
    s.items = sortItems([...s.items,{...blank(),id:`tmp-${code}`,type:'group',code,title,parent:a.code,group:up,path:`${dirOf(a)}/cases/groups/${code}.json`}])
    reindex()
    showNew(index.get(code),a)
    commit(()=>({op:'upsert',item:{type:'group',code,title,parent:a.code,...(up ? {group:up} : {})}}))
    if (tree) { refreshSide(); startRename(code) }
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
  // 侧栏当前内容是否引用了该分组（标题 / 子分组列表 / 分组树 / 用例所在分组路径）
  function sideMentions(code) {
    const side = root.querySelector('.sc-side')
    if (!panel || !side || side.hidden) return false
    if (side.querySelector(`[data-copy-text="${CSS.escape(code)}"]`)) return true
    if (panel.kind === 'view') for (let x = groupOf(index.get(panel.code)); x; x = gUp.get(x)) if (x.code === code) return true
    return false
  }
  // inline：来自思维导图的内联编辑。只原地替换该节点的编号/标题，不重绘整棵树——
  // 失焦保存时若整树重绘，按下鼠标的那个按钮（如刚建分组上的「子分组」）会被替换，随后的 click 丢失，看起来就是“闪一下没反应”
  function renameGroup(g,title,inline=false) {
    const code = g.code
    if (title === index.get(code)?.title) return
    patchLocal(code,{title})
    reindex()
    const node = inline && tree ? locations.get(code) : null, x = index.get(code)
    const ct = node?.isConnected && x ? node.querySelector('.sf-ct') : null
    if (ct) {
      ct.outerHTML = codeTitle(x.code,x.title || '未命名',{pre:`<b>${types[x.type]}</b>`})
      node.title = nodeTip(x)
    } else fillBody(true)
    if (!ct || sideMentions(code)) refreshSide()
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
      // 先保存再还焦点：思维导图里原地改名，节点仍在；侧栏/表格若重绘，则取重绘后的节点，避免焦点落到 body
      if (save && v && index.get(code)) renameGroup(index.get(code),v,true)
      if (focused) locations.get(code)?.focus({preventScroll:true})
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
    const up = x.type === 'group' ? gUp.get(x)?.code || '' : ''
    s.items = s.items.filter(i=>!gone.has(i.code)).map(i=>x.type === 'group' && (i.type === 'case' || i.type === 'group') && i.parent === x.parent && i.group === x.code ? {...i,group:up} : i)
  }
  function pick() {
    const x = index.get(selCode)
    if (x?.type === 'ar') return {a:x,g:''}
    if (x?.type === 'group') return {a:index.get(x.parent),g:x.code}
    if (x?.type === 'case') return {a:index.get(x.parent),g:groupOf(x)?.code || ''}
    const visible = visibleArs()
    return visible.length === 1 ? {a:visible[0],g:''} : null
  }

  let menu, menuAt = {x:120,y:120}
  const closeMenu = () => { try { menu?.hidePopover() } catch {} menu?.remove(); menu = null }
  const outside = e => {
    if (!root.isConnected) { window.removeEventListener('pointerdown',outside,true); return }
    if (menu && !menu.contains(e.target)) closeMenu()
  }
  window.addEventListener('pointerdown',outside,true)
  root.addEventListener('keydown',e=>{ if (e.key === 'Escape' && menu) { closeMenu(); e.stopPropagation() } })
  function showMenu(html,at,label) {
    closeMenu()
    menuAt = at
    menu = document.createElement('div')
    menu.className = 'sc-menu'
    menu.setAttribute('role','menu')
    menu.setAttribute('aria-label',label)
    menu.setAttribute('popover','manual')
    menu.innerHTML = html
    root.append(menu)
    try { menu.showPopover() } catch {}
    const box = menu.getBoundingClientRect()
    menu.style.left = Math.max(4,Math.min(at.x,innerWidth - box.width - 4)) + 'px'
    menu.style.top = Math.max(4,Math.min(at.y,innerHeight - box.height - 4)) + 'px'
    menu.querySelector('button:enabled')?.focus()
  }
  function openMenu(x,at) {
    const need = ['project','ir','sr','ar'].includes(x.type)
    const items = [
      need && button('enter',x.type === 'project' ? '进入项目' : '进入需求',x,'doc'),
      !readonly && x.type === 'ar' && button('newgroup','加分组',x,'folder'),
      !readonly && x.type === 'ar' && button('new','加用例',x,'add'),
      x.type === 'ar' && button('docs','需求文档',x,'doc'),
      !readonly && x.type === 'group' && button('newsub','新建子分组',x,'folder'),
      !readonly && x.type === 'group' && button('newin','新建用例',x,'add'),
      !readonly && x.type === 'group' && button('rename','重命名',x,'edit'),
      !readonly && ['group','case'].includes(x.type) && button('moveto','移动到…',x,'folder'),
      !readonly && x.type === 'group' && button('delgroup','删除分组',x,'trash','sc-danger'),
      x.type === 'case' && button('show','查看详情',x,'doc'),
      !readonly && x.type === 'case' && button('delcase','删除用例',x,'trash','sc-danger')
    ].filter(Boolean)
    if (items.length) showMenu(items.join(''),at,`${name(x)} 操作`)
  }
  // 分组树选择器：缩进显示层级，点选即移动；分组不能选自身或后代
  function openPicker(x,at) {
    const a = index.get(x.parent)
    if (!a) return
    const now = currentUp(x)
    const bad = g => x.type === 'group' && (g.code === x.code || isUnder(g.code,x.code))
    const rows = [{g:null,depth:0},...groupTree(a)].map(({g,depth})=>{
      const code = g?.code || '', here = code === now, off = here || (g && bad(g))
      const label = g ? `${g.code} · ${g.title || '未命名'}` : '（AR 顶层）'
      const tip = here ? '当前位置' : g && bad(g) ? '不能移入自身或其后代' : '移动到此处'
      return button('movehere',label,x,'folder',`sc-pick${here?' sc-here':''}`,off,`data-to="${safe(code)}" style="--d:${depth}" title="${tip}" role="menuitem"`)
    })
    showMenu(`<div class="sc-pickhead">移动「${safe(x.title || x.code)}」到…</div>${rows.join('')}`,at,'选择目标分组')
    menu.classList.add('sc-picker')
  }
  const anchorOf = btn => { const r = btn.getBoundingClientRect(); return {x:r.left,y:r.bottom + 2} }
  root.addEventListener('contextmenu',e=>{
    const node = e.target.closest('.sc-node,tr[data-case],tr[data-gcode]')
    const x = index.get(node?.dataset.case || node?.dataset.gcode || node?.querySelector('.sc-title')?.dataset.code)
    if (!x) return
    e.preventDefault()
    openMenu(x,{x:e.clientX,y:e.clientY})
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
    const taken = takenCodes()
    let max = 0
    for (const c of taken) {
      const m = /^G(\d+)$/.exec(c)
      if (m) max = Math.max(max,+m[1])
    }
    let n = max + 1
    while (taken.has(`G${n}`)) n++
    return `G${n}`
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
    const gv = t.group ?? presetGroup ?? ''
    const groupChoices = option('','未分组',gv)+gOptions(a,gv)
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
  function focusTree(code) {
    const entry = locations.get(code) || root.querySelector('.sc-canvas')
    if (entry?.matches('.sc-title')) reveal(entry.dataset.code)
    entry?.focus({preventScroll:true})
  }
  async function removeItem(x,{direct = false} = {}) {
    if (!x || readonly || !s.writable || deleting) return
    deleting = true
    try {
      const code = x.code, group = x.type === 'group'
      const validate = () => {
        if (!group && below(x).some(c=>c.type === 'case')) throw Error('该用例有下级用例，请先删除或调整下级用例')
      }
      validate()
      if (!direct) {
        const runs = group ? 0 : history(x).length
        const label = group ? '删除分组' : '删除用例'
        const message = group
          ? `「${name(x)}」下的子分组与用例将上移一层。`
          : `「${name(x)}」及其附件将一并删除，且不可撤销。${runs ? `\n注意：该用例有 ${runs} 条执行记录。` : ''}`
        if (!(await confirmDialog({title:`${label}？`,message,confirmLabel:label,danger:true}))) return
        x = index.get(code)
        if (!x || !root.isConnected || !s.writable) return
        validate()
      }
      const active = document.activeElement
      const parent = locations.get(code)?.closest('li')?.parentElement.closest('li')?.querySelector('.sc-title')?.dataset.code || x.parent
      if (panel?.code === code || panel?.caseCode === code) { panel = null; panelMemory = {root:s.root,branch:s.branch,panel:null} }
      // 保持 AR 为选中项；只把焦点还给相邻父节点，避免连续 Delete 误删父分组或用例。
      if (selCode === code) selCode = x.parent
      removeLocal(x)
      reindex()
      fillBody(true)
      refreshHead()
      if (panel) refreshSide()
      else paintSide()
      if (tree && (!active?.isConnected || active === document.body) && !dialogOpen()) focusTree(parent)
      await commit(()=>({op:'delete',code}))
    } finally { deleting = false }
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
      const runs = history(t)
      const moveSelect = readonly ? '' : `<label class="sc-move">移动分组<select data-move="${safe(t.code)}">${option('','未分组',g?.code || '')}${gOptions(a,g?.code || '')}</select></label>${button('moveto','移动到…',t,'folder','sc-moveto')}`
      const runRows = runs.length ? `<table class="sc-runs"><thead><tr><th>执行</th><th>结果</th><th>证据</th></tr></thead><tbody>${runs.map(r=>
        `<tr><td>${codeTitle(r.code,r.title)}</td><td><span class="sc-tag" data-result="${safe(r.result)}">${safe(results[r.result] || r.result)}</span></td><td class="sc-proof">${safe(r.evidence || '—')}</td></tr>`).join('')}</tbody></table>` : '<small>暂无执行记录</small>'
      side.innerHTML = `<header class="sc-tools"><h2>${codeTitle(t.code,t.title)}</h2><span class="sc-fill"></span>${closeBtn}</header>
        <div class="sc-body">
          <div class="sc-tools"><span class="sc-tag">${safe(t.status || '无状态')}</span><span class="sc-tag">${safe(t.module || '未设模块')}</span>${warn(t)}</div>
          ${text('所属 AR',name(a))}
          <section><h3>分组</h3><pre>${safe(g ? gpath(g) : '未分组')}</pre>${moveSelect}</section>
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
        try { moveItem(t,move.value) }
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
      side.innerHTML = `<header class="sc-tools"><h2>${codeTitle(x.code,x.title)}</h2><span class="sc-fill"></span>${closeBtn}</header>
        <div class="sc-body">
          <div class="sc-tools"><span class="sc-tag">${types[x.type]}</span>${x.status ? `<span class="sc-tag">${safe(x.status)}</span>` : ''}${isAR ? `<span class="sc-tag">${st.tests.length} 用例</span><span class="sc-tag">${gs.length} 分组</span><span class="sc-tag">AC ${st.count}/${st.ac.length}</span>` : `<span class="sc-tag">${kids.length} 下级</span>`}</div>
          ${isAR ? text('需求摘要',doc.length > 360 ? doc.slice(0,360) + '…' : doc) : ''}
          ${isAR ? `<section><h3>验收条件</h3>${tags || '<small>暂无验收条件</small>'}</section>` : ''}
          ${isAR && gs.length ? `<section><h3>分组</h3>${groupTree(x).map(({g,depth})=>`<div class="sc-file" style="padding-left:${depth*16}px">${icon('folder')}${codeTitle(g.code,g.title || '未命名')}<small>${rollupText(g)}</small></div>`).join('')}</section>` : ''}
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
      const members = casesIn(g), subs = subgroups(g)
      const upNow = gUp.get(g)?.code || ''
      side.innerHTML = `<form><header class="sc-tools"><h2>${codeTitle(g.code,g.title || '未命名',{pre:'<b>分组</b>'})}</h2><span class="sc-fill"></span>${closeBtn}</header>
        <div class="sc-body">
          ${field('分组名称','title',g.title,0,true)}
          ${readonly ? '' : `<label>上级分组<select name="group">${option('','（AR 顶层）',upNow)}${gOptions(a,upNow,g)}</select></label>`}
          <section><h3>子分组（${subs.length}）</h3>${subs.length ? subs.map(x=>`<div class="sc-file">${icon('folder')}${codeTitle(x.code,x.title || '未命名')}<small>${rollupText(x)}</small></div>`).join('') : '<small>暂无子分组</small>'}</section>
          <section><h3>组内用例（${members.length}）</h3>${members.length ? members.map(x=>`<div class="sc-file">${icon('doc')}${codeTitle(x.code,x.title)}</div>`).join('') : '<small>暂无用例，可拖动用例到分组节点或在用例详情中选择分组</small>'}</section>
        </div>
        <footer class="sc-tools"><div role="alert"></div>
          ${readonly ? '' : button('newsub','新建子分组',g,'folder') + button('newin','新建组内用例',g,'add') + button('delgroup','删除分组',g,'trash','sc-danger')}
          <button type="submit" class="sc-primary">${icon('check')}保存</button></footer></form>`
      wireForm(side.querySelector('form'),async data=>{
        const title = (data.get('title') || '').trim()
        if (!title) throw Error('分组名称不能为空')
        renameGroup(g,title)
        if (!readonly && data.has('group')) moveItem(g,data.get('group') || '')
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
    const deletion = action === 'delgroup' || action === 'delcase'
    const fromMenu = btn.closest('.sc-menu')
    closeMenu()
    if (deletion && fromMenu) locations.get(x?.code)?.focus({preventScroll:true})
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
      if (action === 'newsub') return addGroup(index.get(x.parent),x.code)
      if (action === 'menu') return openMenu(x,anchorOf(btn))
      if (action === 'moveto') return openPicker(x,btn.closest('.sc-menu') ? menuAt : anchorOf(btn))
      if (action === 'movehere') return moveItem(x,btn.dataset.to,true)
      if (action === 'newgroup') return addGroup(x)
      if (action === 'tbgroup' || action === 'tbcase') {
        const at = pick()
        if (!at?.a) return ctx.toast('请先选择一个需求或分组')
        return action === 'tbgroup' ? addGroup(at.a,at.g) : addCase(at.a,at.g)
      }
      if (action === 'rename') return startRename(x.code)
      if (deletion) return await removeItem(x)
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
        paint('mode')
      }
    } catch (err) { feedback(err) }
  })
  paint()
}
