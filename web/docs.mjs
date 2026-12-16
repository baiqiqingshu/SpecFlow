import {editor, icon, markdown} from './editor.mjs'
import {buildCommand} from './main.mjs'
import {states} from './entities.mjs'

const folds = new Map()
let pendingEdit = null
let lastQuery = '', lastActive = '', refocus = false, searchKey = null
const lowCache = new Map()
const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
function markText(text, terms, esc) {
  if (!terms.length) return esc(text)
  const re = new RegExp('('+[...terms].sort((a,b) => b.length-a.length).map(reEsc).join('|')+')','gi')
  return String(text).split(re).map((x,i) => i % 2 ? `<mark>${esc(x)}</mark>` : esc(x)).join('')
}
const SIDE_KEY = 'specflow-side-off'
const stateFlows = {
  draft:['interview','refine'], analyzing:['refine','spec-check','design','ppt','cases'],
  developing:['implement','review','reconcile','test'], paused:['reconcile','branch'],
  done:['delivery','deploy','spec-update','archive'], archived:['archive','debt']
}
const projectFlows = ['spec-init','spec-update','spec-check','debt']
const docFlows = [
  [/(^|\/)requirement\.md$/,['interview','refine','spec-check']], [/(^|\/)design\.md$/,['design','review']],
  [/(^|\/)delivery\.md$/,['delivery','test','deploy']], [/(^|\/)plan\.md$/,['implement']],
  [/(^|\/)spec-delta\.md$/,['spec-update']], [/(^|\/)cases(-delta)?\.md$|(^|\/)cases\//,['cases']],
  [/\/spec\/index\.md$/,['spec-init','spec-update','spec-check']], [/\/spec\//,['spec-update','spec-check']]
]

export function recommend(flows, item, docName = '', path = '') {
  const hit = new Map()
  const add = (id, score, why) => {
    const h = hit.get(id) || {score:0, why:[]}
    h.score += score
    if (!h.why.includes(why)) h.why.push(why)
    hit.set(id,h)
  }
  if (item?.type === 'project') projectFlows.forEach((id,i) => add(id,10-i,'项目规范'))
  else if (item && stateFlows[item.status]) stateFlows[item.status].forEach((id,i) => add(id,10-i,`状态·${states.get(item.status)}`))
  const rule = docFlows.find(([re]) => re.test(path))
  if (rule) rule[1].forEach((id,i) => add(id,8-i,`文档·${docName || base(path)}`))
  return flows.map((w,i) => ({w, i, score:hit.get(w.id)?.score || 0, why:hit.get(w.id)?.why || []}))
    .sort((a,b) => b.score-a.score || a.i-b.i)
}

export async function sendBridge(ctx, w, code, item, prompt) {
  const project = item?.type === 'project' ? item.code : item?.projectIds?.[0] || ''
  const res = await ctx.api('bridgeEnqueue',{title:`${w.title} · ${code}`, prompt:prompt || buildCommand(w,code,ctx.s,null), workflow:w.id, code, project})
  let n = res?.pending ?? res?.queue
  if (n == null) try { n = (await ctx.api('bridgeStatus')).pending } catch {}
  ctx.toast(`已发送到 OpenBitFun，队列 ${n ?? '—'}`)
}

const spec = {
  index:'规范索引', rules:'项目规则', 'business-rules':'业务规则', architecture:'架构设计', database:'数据库设计',
  features:'功能清单', examples:'示例', cases:'测试用例', debt:'技术债', evolution:'演进记录'
}
const names = {...spec, requirement:'需求说明', design:'设计方案', delivery:'交付说明', 'spec-delta':'规范变更',
  plan:'实施方案', 'cases-delta':'测试用例变更'}
const groups = new Map(Object.entries({
  '.specflow':'全局配置', templates:'文档模板', projects:'项目', spec:'项目知识', requirements:'需求',
  cases:'测试用例', verification:'执行记录', attachments:'附件', rules:'规则', issues:'问题单'
}))
const types = {project:'项目', ir:'初始需求', sr:'系统需求', ar:'分配需求', issue:'问题单'}
const globalTemplates = '.specflow/templates/'
const base = path => path.slice(path.lastIndexOf('/')+1)
const dir = path => path.slice(0,path.lastIndexOf('/')+1)
const front = /^\uFEFF?---\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/
const body = (text = '') => text.replace(front,'')
const isTemplate = path => path.startsWith(globalTemplates) || /^projects\/[^/]+\/templates\//.test(path)
const filename = path => {
  const key = base(path).replace(/\.md$/i,'')
  return Object.hasOwn(names,key) ? names[key] : key
}
const textExt = /\.(?:json|md|txt|csv|sql|xml|svg)$/i
const imgExt = /\.(?:png|jpe?g|gif|webp|bmp)$/i
const mimes = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',svg:'image/svg+xml'}
const fmtSize = n => n > 1048576 ? (n/1048576).toFixed(1)+' MiB' : n > 1024 ? (n/1024).toFixed(1)+' KiB' : n+' B'

export function assetDialog(ctx, path, label) {
  const {esc} = ctx
  const dialog = document.createElement('dialog')
  dialog.className = 'sd-a-dialog'
  dialog.setAttribute('aria-label',label)
  dialog.innerHTML = `<header><strong>${icon('file')}${esc(label)}</strong><button type="button" class="sd-icon" data-close aria-label="关闭">✕</button></header><div class="sd-a-body"><div class="sd-empty">加载中…</div></div>`
  dialog.onclick = e => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close() }
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  const bodyBox = dialog.querySelector('.sd-a-body')
  ctx.api('assetRead',{path}).then(asset => {
    if (!dialog.isConnected) return
    const name = base(path)
    if (!asset.binary) {
      bodyBox.innerHTML = `<pre>${esc(asset.text)}</pre>`
    } else if (imgExt.test(name)) {
      const mime = mimes[name.split('.').pop().toLowerCase()] || 'image/png'
      bodyBox.innerHTML = `<div class="sd-a-preview"><img alt="${esc(name)}" src="data:${mime};base64,${asset.base64}"></div><small>${esc(name)} · ${fmtSize(asset.size)}</small>`
    } else {
      bodyBox.innerHTML = `<div class="sd-a-file"><p><strong>${esc(name)}</strong></p><p><small>二进制文件 · ${fmtSize(asset.size)}</small></p><button type="button" data-download class="sd-main">${icon('download')}下载</button></div>`
      bodyBox.querySelector('[data-download]').onclick = () => {
        const bytes = Uint8Array.from(atob(asset.base64),c => c.charCodeAt(0))
        const url = URL.createObjectURL(new Blob([bytes]))
        const a = document.createElement('a')
        a.href = url
        a.download = name
        a.click()
        setTimeout(() => URL.revokeObjectURL(url),5000)
      }
    }
  }).catch(err => {
    if (dialog.isConnected) bodyBox.innerHTML = `<div class="sd-empty">无法读取资产：${esc(err.message)}</div>`
  })
  return dialog
}

const TREE_KEY = 'specflow-tree-w'
const timeOf = (text,key) => {
  const found = String(text || '').match(new RegExp(`^${key}: "(.+)"$`,'m'))
  return found ? Date.parse(found[1]) || 0 : 0
}
const sorts = {
  name: null,
  updated: p => timeOf(p.text,'updatedAt') || timeOf(p.text,'createdAt'),
  created: p => timeOf(p.text,'createdAt')
}
let treeSort = 'name'

export function render(el, ctx) {
  const {s,page,esc} = ctx
  const {files = {}, items = []} = s
  const templates = page === 'templates', knowledge = page === 'knowledge'
  const owners = new Map(items.filter(x => x.path && Object.hasOwn(types,x.type)).map(x => [dir(x.path),x]))
  const projects = items.filter(x => x.type === 'project')
  const selected = items.find(x => x.code === ctx.code)
  const project = selected?.type === 'project' ? selected : projects.find(x => x.code === selected?.projectIds?.[0]) || projects[0]
  const prefix = project ? dir(project.path) : ''
  const exists = p => Object.hasOwn(files,p)
  const paths = new Set(Object.keys(files).filter(p => /\.md$/i.test(p) && !/^users\//i.test(p) &&
    (knowledge ? project && p.startsWith(prefix+'spec/') : isTemplate(p) === templates)))
  const add = (folder,labels) => Object.keys(labels).forEach(k => paths.add(folder+k+'.md'))
  if (templates) {
    add(globalTemplates,names)
    for (const x of projects) add(dir(x.path)+'templates/',names)
  } else if (knowledge && project) add(prefix+'spec/',spec)

  const target = templates ? (selected && project ? prefix+'templates/' : globalTemplates) :
    !knowledge && selected?.path && selected.type !== 'project' ? dir(selected.path) : prefix+'spec/'
  const list = [...paths].sort()
  const path = [ctx.path, target+'index.md', target+'requirement.md', list.find(p => p.startsWith(target)), list[0]].find(p => paths.has(p))
  const root = document.createElement('section')
  root.className = 'sf-docs'
  if (!templates) root.classList.add('with-side')
  if (!templates && localStorage.getItem(SIDE_KEY)) root.dataset.side = 'off'
  el.replaceChildren(root)
  const title = templates ? '文档模板' : knowledge ? '项目知识' : '文档目录'
  const picker = knowledge && project ? `<select aria-label="选择项目">${projects.map(x => `<option value="${esc(x.code)}" ${x === project?'selected':''}>${esc(x.title)} · ${esc(x.code)}</option>`).join('')}</select>` : ''
  root.innerHTML = `<aside class="sd-tree" aria-label="${title}"><div class="sd-tree-head"><strong>${title}</strong><small>${paths.size} 项</small>${picker}<label class="sd-sort">排序<select aria-label="文档排序"><option value="name">按名称</option><option value="updated" ${treeSort==='updated'?'selected':''}>按更新时间↓</option><option value="created" ${treeSort==='created'?'selected':''}>按创建时间↓</option></select></label></div><div class="sd-search"><input type="search" autocomplete="off" spellcheck="false" placeholder="搜索文档名、路径、需求、正文  (Ctrl+K)" aria-label="搜索文档目录" title="Ctrl+K 或 / 聚焦；↑↓ 选择，回车打开，Esc 清空"></div><div class="sd-entries" aria-label="文档目录"></div></aside><section class="sd-panel"></section>`
  const tree = root.querySelector('.sd-entries'), panel = root.lastElementChild
  const treeBox = root.querySelector('.sd-tree')
  const savedTreeW = +localStorage.getItem(TREE_KEY)
  if (savedTreeW) treeBox.style.width = Math.min(480, Math.max(180, savedTreeW)) + 'px'
  ;(() => {
    const grip = document.createElement('div')
    grip.className = 'sd-grip'
    grip.title = '拖动调整文件树宽度，双击恢复默认'
    grip.setAttribute('role', 'separator')
    grip.setAttribute('aria-orientation', 'vertical')
    grip.setAttribute('aria-label', '调整文件树宽度')
    treeBox.append(grip)
    const clamp = w => Math.min(480, Math.max(180, w))
    grip.addEventListener('pointerdown', event => {
      event.preventDefault()
      grip.setPointerCapture(event.pointerId)
      grip.dataset.active = '1'
      const move = e => {
        const width = clamp(Math.round(e.clientX - treeBox.getBoundingClientRect().left))
        treeBox.style.width = width + 'px'
        localStorage.setItem(TREE_KEY, String(width))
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
      localStorage.removeItem(TREE_KEY)
      treeBox.style.width = ''
    })
  })()
  let assetHost = null, hits = null, terms = [], assetHits = [], assetsCache = [], afterAssets = () => {}
  function buildTree() {
    tree.replaceChildren()
    folders.clear()
    folders.set('', tree)
    let ordered = list
    if (treeSort !== 'name') {
      const rank = sorts[treeSort]
      ordered = [...list].sort((a, b) => (rank({text: exists(b) ? files[b] : ''}) - rank({text: exists(a) ? files[a] : ''})) || (a < b ? -1 : a > b ? 1 : 0))
    }
    for (const p of ordered) {
      if (hits && !hits.has(p)) continue
      let folder = ''
      for (const key of p.split('/').slice(0,-1)) {
        if (!folders.has(folder+key+'/')) row(folder+key,true)
        folder += key+'/'
      }
      row(p,false)
    }
    if (hits) {
      if (assetHits.length) {
        const box = document.createElement('div')
        box.className = 'sd-sres'
        box.innerHTML = `<div class="sd-a-hint">静态资源 · ${assetHits.length} 项</div>` + assetHits.map(a => `<div class="sd-row"><button type="button" class="sd-item" data-sres="${esc(a.rel)}" title="${esc(a.rel)}">${imgExt.test(a.name) ? icon('image') : icon('file')}<span>${markText(a.name,terms,esc)}<small class="sd-sp">${markText(a.rel,terms,esc)}</small></span></button></div>`).join('')
        tree.append(box)
      }
      if (!hits.size && !assetHits.length) tree.insertAdjacentHTML('beforeend','<div class="sd-empty">无匹配文档</div>')
    }
    if (assetHost) { assetHost.hidden = !!hits; tree.append(assetHost) }
  }
  const sep = s.root?.includes('\\') ? '\\' : '/'
  const absolute = p => (s.root || '').replace(/[\\/]+$/,'')+sep+p.replaceAll('/',sep)
  const copy = (p,label) => `<button type="button" data-copy="${esc(p)}" class="sd-icon" title="复制绝对路径：${esc(absolute(p))}" aria-label="复制${esc(label)}的绝对路径" ${s.root?'':'disabled'}>${icon('copy')}</button>`
  const folders = new Map([['',tree]])
  const ownerDetail = o => `${types[o.type]} · ${o.code}${o.status && states.has(o.status) ? ' · '+states.get(o.status) : ''}`
  function row(p,folder) {
    const parent = folders.get(dir(p))
    const owner = owners.get(p+'/')
    const label = !folder ? filename(p) : owner ? owner.title : groups.get(base(p)) || base(p)
    const hl = x => hits ? markText(x,terms,esc) : esc(x)
    const opened = folder && (hits ? true : folds.has(p) ? folds.get(p) : path.startsWith(p+'/') || !dir(p))
    const action = folder ? `aria-expanded="${opened}" data-folder="${esc(p)}"` : `data-file="${esc(p)}" ${path === p?'aria-current="page"':''}`
    const detail = owner ? ownerDetail(owner) : !folder && !exists(p) ? '未创建' : ''
    const entry = document.createElement('div')
    entry.className = 'sd-entry'
    entry.innerHTML = `<div class="sd-row"><button type="button" class="sd-item" ${action} title="${esc(label)} · ${esc(p)}">${folder ? icon('arrow')+icon('folder') : icon('file')}<span>${hl(label)}${detail ? `<small${owner ? ` data-oc="${esc(owner.code)}"` : ''}>${hl(detail)}</small>` : ''}${hits && !folder ? `<small class="sd-sp">${hl(p)}</small>${hits.get(p)?.snip ? `<small class="sd-snip">${hits.get(p).snip}</small>` : ''}` : ''}</span></button>${copy(p,label)}</div>`
    parent.append(entry)
    if (folder) {
      const children = document.createElement('div')
      children.className = 'sd-children'
      children.hidden = !opened
      entry.append(children)
      folders.set(p+'/',children)
    }
  }
  const ownerOf = p => owners.get(dir(p)) || owners.get(dir(p).replace(/(?:spec|templates)\/$/,''))
  const searchBox = treeBox.querySelector('.sd-search input'), countEl = treeBox.querySelector('.sd-tree-head small')
  function lowOf(p) {
    const src = files[p]
    let c = lowCache.get(p)
    if (!c || c.src !== src) lowCache.set(p,c = {src,low:body(src).toLowerCase(),text:body(src)})
    return c
  }
  function snippet(p) {
    const {low,text} = lowOf(p)
    const shown = low.length === text.length ? text : low
    let at = -1, len = 0
    for (const w of terms) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) { at = i; len = w.length } }
    if (at < 0) return ''
    const from = Math.max(0,at-18), to = Math.min(shown.length,at+len+44)
    return (from ? '…' : '') + markText(shown.slice(from,to).replace(/\s+/g,' '),terms,esc) + (to < shown.length ? '…' : '')
  }
  function runSearch(q) {
    terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) { hits = null; assetHits = []; return }
    hits = new Map()
    for (const p of list) {
      const o = ownerOf(p)
      const head = [filename(p),base(p),p,o?.code,o?.title].filter(Boolean).join('\n').toLowerCase()
      const low = exists(p) ? lowOf(p).low : ''
      let ok = true, inBody = false
      for (const w of terms) {
        const inLow = low.includes(w)
        if (inLow) inBody = true
        else if (!head.includes(w)) { ok = false; break }
      }
      if (ok) hits.set(p,{snip:inBody ? snippet(p) : ''})
    }
    assetHits = assetsCache.filter(a => terms.every(w => a.rel.toLowerCase().includes(w)))
  }
  const hitButtons = () => [...tree.querySelectorAll('.sd-item[data-file],.sd-item[data-sres]')]
  function setActive(i, scroll = true) {
    const all = hitButtons()
    for (const r of tree.querySelectorAll('.sd-row[data-active]')) { r.removeAttribute('data-active'); r.firstElementChild.removeAttribute('aria-selected') }
    if (!hits || !all.length) { lastActive = ''; return }
    const b = all[Math.max(0,Math.min(all.length-1,i))]
    b.parentElement.dataset.active = '1'
    b.setAttribute('aria-selected','true')
    lastActive = b.dataset.file || ''
    if (scroll) b.scrollIntoView({block:'nearest'})
  }
  function applySearch(keepActive) {
    runSearch(searchBox.value)
    buildTree()
    countEl.textContent = hits ? `命中 ${hits.size+assetHits.length} / ${paths.size}` : `${paths.size} 项`
    const all = hitButtons()
    const keep = keepActive ? all.findIndex(b => b.dataset.file === lastActive) : -1
    setActive(keep >= 0 ? keep : 0,!!hits)
    if (!hits) { const current = tree.querySelector('[aria-current]'); if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2 }
    else if (keep < 0) tree.scrollTop = 0
  }
  afterAssets = found => { assetsCache = found; if (hits) applySearch(true) }
  let searchTimer
  const sync = () => { lastQuery = searchBox.value.trim(); applySearch(false) }
  searchBox.value = lastQuery
  searchBox.oninput = () => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(sync,80)
  }
  const flushSearch = () => { if (searchTimer) { clearTimeout(searchTimer); searchTimer = 0; sync() } }
  const openActive = () => {
    const b = hitButtons().find(x => x.parentElement.dataset.active)
    if (!b) return
    if (b.dataset.sres) return assetDialog(ctx,assetsBase+b.dataset.sres,b.dataset.sres)
    if (b.dataset.file === path) return
    refocus = true
    ctx.go(page,ownerOf(b.dataset.file)?.code || ctx.code,b.dataset.file)
  }
  searchBox.onkeydown = e => {
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      flushSearch()
      const all = hitButtons()
      const at = all.findIndex(b => b.parentElement.dataset.active)
      setActive(at < 0 ? 0 : at+(e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      flushSearch()
      openActive()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      clearTimeout(searchTimer)
      searchTimer = 0
      if (searchBox.value) { searchBox.value = ''; sync() } else searchBox.blur()
    }
  }
  tree.addEventListener('mouseover',e => {
    const b = e.target.closest('.sd-item[data-file],.sd-item[data-sres]')
    if (hits && b && !b.parentElement.dataset.active) setActive(hitButtons().indexOf(b),false)
  })
  if (searchKey) document.removeEventListener('keydown',searchKey)
  document.addEventListener('keydown',searchKey = e => {
    if (!root.isConnected) { document.removeEventListener('keydown',searchKey); return }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable
    if (((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing)) {
      if (document.querySelector('dialog[open]')) return
      e.preventDefault()
      searchBox.focus()
      searchBox.select()
    }
  })
  if (lastQuery) runSearch(lastQuery)
  buildTree()
  if (hits) {
    countEl.textContent = `命中 ${hits.size+assetHits.length} / ${paths.size}`
    const all = hitButtons()
    setActive(Math.max(0,all.findIndex(b => b.dataset.file === (lastActive || path))),false)
    tree.querySelector('.sd-row[data-active]')?.scrollIntoView({block:'nearest'})
  }
  if (refocus) { refocus = false; setTimeout(() => searchBox.focus(),0) }
  treeBox.querySelector('.sd-sort select').onchange = e => {
    treeSort = e.target.value
    buildTree()
    if (hits) setActive(0,false)
    const current = tree.querySelector('[aria-current]')
    if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2
  }

  // 静态资源虚拟节点：owner 为项目或 AR 时展示同 owner 的 assets 目录（无资产也显示）
  let renderAssets = () => {}
  const pathOwner = path ? ownerOf(path) : null
  const assetOwner = ['project','ar','issue'].includes(pathOwner?.type) ? pathOwner :
    !templates && !knowledge && ['project','ar','issue'].includes(selected?.type) ? selected :
    knowledge && project ? project : null
  const assetsBase = assetOwner ? (assetOwner.type === 'project' ? dir(assetOwner.path)+'spec/assets/' : dir(assetOwner.path)+'assets/') : ''
  if (assetOwner) {
    const writableAssets = s.writable
    async function mutate(data) {
      return ctx.mutate({op:'asset',...data})
    }
    assetHost = document.createElement('div')
    assetHost.className = 'sd-assets'
    tree.append(assetHost)
    renderAssets = async () => {
      let assets
      try { assets = (await ctx.api('assetsList',{code:assetOwner.code})).assets.filter(x => x.name !== '.gitkeep') }
      catch (err) { assetHost.innerHTML = `<div class="sd-a-head"><strong>静态资源</strong><div class="sd-empty">${esc(err.message)}</div></div>`; return }
      if (!assetHost.isConnected) return
      const openKey = sub => `asset:${assetOwner.code}:${sub||''}`
      assetHost.innerHTML = ''
      const dirs = new Set([''])
      for (const a of assets) {
        let acc = ''
        for (const part of a.rel.split('/').slice(0,-1)) { acc = acc ? acc+'/'+part : part; dirs.add(acc) }
      }
      const dirList = [...dirs].sort()
      const fileRow = (a,depth) => `<div class="sd-a-row" style="--depth:${depth}"><button type="button" class="sd-item" data-afile="${esc(a.rel)}" title="${esc(a.rel)} · ${fmtSize(a.size)}">${imgExt.test(a.name)?icon('image'):icon('file')}<span>${esc(a.name)}<small>${fmtSize(a.size)}</small></span></button>
        <span class="sd-a-tools"><button type="button" class="sd-icon" data-arename="${esc(a.rel)}" title="重命名" ${writableAssets?'':'disabled'}>${icon('edit')}</button>
        <button type="button" class="sd-icon" data-amove="${esc(a.rel)}" title="移动到" ${writableAssets?'':'disabled'}>${icon('move')}</button>
        <button type="button" class="sd-icon" data-adelete="${esc(a.rel)}" title="删除" ${writableAssets?'':'disabled'}>${icon('trash')}</button></span></div>`
      const html = []
      const rowsFor = parent => {
        const depth = parent ? parent.split('/').length : 0
        for (const d of dirList) {
          if (!d) continue
          const parentOf = d.includes('/') ? d.slice(0,d.lastIndexOf('/')) : ''
          if (parentOf !== parent) continue
          const label = base(d)
          const opened = folds.get(openKey(d)) !== false
          html.push(`<div class="sd-a-row" data-adrop="${esc(d)}" style="--depth:${depth}"><button type="button" class="sd-item" data-afold="${esc(d)}" title="${esc(d)}">${icon('arrow')}${icon('folder')}<span>${esc(label)}</span></button>
            <span class="sd-a-tools"><button type="button" class="sd-icon" data-aupload="${esc(d)}" title="上传到此文件夹" ${writableAssets?'':'disabled'}>${icon('upload')}</button>
            <button type="button" class="sd-icon" data-arename="${esc(d)}" title="重命名文件夹" ${writableAssets?'':'disabled'}>${icon('edit')}</button>
            <button type="button" class="sd-icon" data-adelete="${esc(d)}" title="删除文件夹（含内容）" ${writableAssets?'':'disabled'}>${icon('trash')}</button></span></div>`)
          if (opened) {
            rowsFor(d)
            for (const a of assets) {
              const aparent = a.rel.includes('/') ? a.rel.slice(0,a.rel.lastIndexOf('/')) : ''
              if (aparent === d) html.push(fileRow(a,depth+1))
            }
          }
        }
        if (!parent) for (const a of assets) if (!a.rel.includes('/')) html.push(fileRow(a,0))
      }
      rowsFor('')
      const rootOpen = folds.get(openKey('')) !== false
      const head = document.createElement('div')
      head.className = 'sd-a-head sd-a-row'
      head.dataset.adrop = ''
      head.innerHTML = `<button type="button" class="sd-item" data-afold="" aria-expanded="${rootOpen}" title="${esc(assetsBase)}">${icon('arrow')}${icon('folder')}<span>静态资源<small>${assets.length} 项 · 可拖放上传</small></span></button>
        <span class="sd-a-tools"><button type="button" class="sd-icon" data-aupload="" title="上传文件" ${writableAssets?'':'disabled'}>${icon('upload')}</button>
        <button type="button" class="sd-icon" data-amkdir="" title="新建文件夹" ${writableAssets?'':'disabled'}>${icon('plus')}</button></span>`
      assetHost.append(head)
      const box = document.createElement('div')
      box.className = 'sd-a-tree'
      box.hidden = !rootOpen
      box.innerHTML = html.join('') || `<div class="sd-a-hint">暂无资产，可先上传或拖放文件到此处</div>`
      assetHost.append(box)
      afterAssets(assets)
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      input.hidden = true
      assetHost.append(input)
      let uploadDir = ''
      const upload = async (picked,sub) => {
        for (const f of picked) {
          if (f.size > 8*1024*1024) { ctx.toast(`${f.name} 超过 8 MiB，已跳过`); continue }
          const target = assetsBase+(sub ? sub+'/' : '')+f.name.replaceAll('\\','/').replace(/^.*\//,'')
          try {
            if (textExt.test(f.name)) {
              await mutate({action:'write',path:target,text:await f.text()})
            } else {
              const buf = new Uint8Array(await f.arrayBuffer())
              let bin = ''
              for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode(...buf.subarray(i,i+8192))
              await mutate({action:'write',path:target,base64:btoa(bin)})
            }
            ctx.toast(`已上传 ${f.name}`)
          } catch (err) { ctx.toast(`${f.name}：${err.message}`) }
        }
        renderAssets()
      }
      input.onchange = () => { upload([...input.files],uploadDir); input.value = '' }
      assetHost.onclick = async e => {
        const btn = e.target.closest('button')
        if (!btn) return
        try {
          if (btn.dataset.afold != null) {
            const sub = btn.dataset.afold
            const key = openKey(sub)
            if (!sub) {
              box.hidden = !box.hidden
              btn.setAttribute('aria-expanded',!box.hidden)
              folds.set(key,!box.hidden)
            } else {
              folds.set(key,!(folds.get(key) !== false))
              renderAssets()
            }
            return
          }
          if (btn.dataset.afile) return assetDialog(ctx,assetsBase+btn.dataset.afile,btn.dataset.afile)
          if (btn.dataset.aupload != null) { uploadDir = btn.dataset.aupload; input.click(); return }
          if (btn.dataset.amkdir != null) {
            const name = prompt('新建文件夹名称（可含 / 多级）：')
            if (!name) return
            const rel = name.replace(/^\/+|\/+$/g,'')
            if (!rel) return
            await mutate({action:'mkdir',path:assetsBase+rel})
            ctx.toast('已创建文件夹')
            return renderAssets()
          }
          if (btn.dataset.arename) {
            const rel = btn.dataset.arename
            const isDir = dirList.includes(rel)
            const name = prompt(isDir ? '重命名文件夹为：' : '重命名文件为：',base(rel))
            if (!name || name === base(rel)) return
            if (/[/\\]/.test(name)) return ctx.toast('名称不能包含 / 或 \\')
            const parent = rel.includes('/') ? rel.slice(0,rel.lastIndexOf('/')+1) : ''
            await mutate({action:'rename',from:assetsBase+rel,to:assetsBase+parent+name})
            ctx.toast('已移动，文档引用已同步更新')
            return renderAssets()
          }
          if (btn.dataset.amove) {
            const rel = btn.dataset.amove
            const targets = ['',...dirList.filter(Boolean)]
            const listing = targets.map((d,i) => `${i}: ${d || '（根目录）'}`).join('\n')
            const pick = prompt(`移动 ${base(rel)} 到哪个目录？输入序号：\n${listing}`,'0')
            if (pick == null) return
            const idx = parseInt(pick,10)
            if (!(idx >= 0 && idx < targets.length)) return ctx.toast('序号无效')
            const dest = targets[idx]
            const current = rel.includes('/') ? rel.slice(0,rel.lastIndexOf('/')) : ''
            if (dest === current) return
            await mutate({action:'rename',from:assetsBase+rel,to:assetsBase+(dest?dest+'/':'')+base(rel)})
            ctx.toast('已移动，文档引用已同步更新')
            return renderAssets()
          }
          if (btn.dataset.adelete) {
            const rel = btn.dataset.adelete
            const isDir = dirList.includes(rel)
            if (!confirm(isDir ? `删除文件夹 ${rel} 及其全部内容？该操作不可撤销。` : `删除资产 ${rel}？`)) return
            await mutate({action:'delete',path:assetsBase+rel})
            ctx.toast('已删除')
            return renderAssets()
          }
        } catch (err) { ctx.toast(err.message) }
      }
      assetHost.ondragover = e => {
        if (writableAssets && e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }
      }
      assetHost.ondrop = e => {
        if (!writableAssets || !e.dataTransfer?.files?.length) return
        e.preventDefault()
        const row = e.target.closest('[data-adrop]')
        upload([...e.dataTransfer.files],row ? row.dataset.adrop : '')
      }
    }
    renderAssets()
  }

  let flushHook = () => Promise.resolve(true)
  if (!templates) {
    const kinds = ['project','ir','sr','ar']
    const pOwner = path ? ownerOf(path) : null
    let subject = kinds.includes(pOwner?.type) ? pOwner : kinds.includes(selected?.type) ? selected : project
    const code = subject?.code
    const flowsHtml = () => {
    const ranked = recommend(s.workflows || [], subject, path ? filename(path) : '', path || '')
    const topId = ranked[0]?.score ? ranked[0].w.id : ''
    const flowHtml = ({w,why}) => `<div class="sd-flow${why.length ? ' rec' : ''}${w.id === topId ? ' top' : ''}"><button type="button" class="sd-flow-main" data-wf="${esc(w.id)}" title="复制 /sf ${esc(w.id)} ${esc(code || '')} 指令" ${code ? '' : 'disabled'}><span class="sd-flow-t">${esc(w.title)}${w.id === topId ? '<i>首选</i>' : ''}</span><small>${esc(w.stage)} · ${esc(w.id)}</small>${why.length ? `<span class="sd-why">${why.map(x => `<em>${esc(x)}</em>`).join('')}</span>` : ''}</button><button type="button" class="sd-flow-run" data-wfrun="${esc(w.id)}" title="在 OpenBitFun 执行" aria-label="在 OpenBitFun 执行：${esc(w.title)}" ${code ? '' : 'disabled'}>执行</button></div>`
    const recs = ranked.filter(r => r.why.length), others = ranked.filter(r => !r.why.length)
    return `${recs.length ? `<div class="sd-flows-h">推荐</div>${recs.map(flowHtml).join('')}<div class="sd-flows-h">全部工作流</div>` : ''}${others.map(flowHtml).join('') || (ranked.length ? '' : '<div class="sd-empty">暂无可用工作流</div>')}`
    }
    const stateTag = st => st && states.has(st) ? `<span class="en-tag" data-status="${esc(st)}">${esc(states.get(st))}</span>` : '<span class="en-tag">未设置</span>'
    let status = subject?.status
    const stateOptions = [...states.entries()]
    if (status && !states.has(status)) stateOptions.push([status,`${status}（历史值）`])
    const side = document.createElement('aside')
    side.className = 'sd-side'
    side.setAttribute('aria-label','技能工作流')
    side.innerHTML = `<div class="sd-side-head"><strong>技能工作流</strong><button type="button" class="sd-icon" data-side="toggle" aria-expanded="${root.dataset.side !== 'off'}" title="折叠或展开技能工作流" aria-label="折叠或展开技能工作流">${icon('arrow')}</button></div>
      <div class="sd-side-body"><div class="sd-subject">${subject ? `<small>${types[subject.type]}</small><span><b>${esc(subject.code)}</b> ${esc(subject.title)}</span>` : '<small>暂无当前需求或项目</small>'}</div>
      ${subject ? `<label class="sd-state"><span>状态<span class="sd-st-tag">${stateTag(status)}</span></span><select data-side="state" aria-label="修改${esc(subject.code)}状态" ${s.writable ? '' : 'disabled'}>${status ? '' : '<option value="" selected disabled>未设置</option>'}${stateOptions.map(([id,text]) => `<option value="${esc(id)}" ${id === status ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>${s.writable ? '' : '<small>当前分支只读，无法修改状态</small>'}</label>` : ''}
      <div class="sd-flows">${flowsHtml()}</div>
      <div class="sd-bridge" role="status"></div></div>`
    root.append(side)
    const bridgeBox = side.querySelector('.sd-bridge')
    const paintBridge = async () => {
      let on = '0', text = 'OpenBitFun 状态不可用，可点击复制'
      try {
        const b = await ctx.api('bridgeStatus')
        on = b?.connected ? '1' : '0'
        text = b?.connected ? `OpenBitFun 已连接 · 队列 ${b.pending ?? 0}` : 'OpenBitFun 小应用未连接，可点击复制'
      } catch {}
      if (!bridgeBox.isConnected) return
      bridgeBox.dataset.on = on
      bridgeBox.textContent = text
    }
    paintBridge()
    const poll = setInterval(() => bridgeBox.isConnected ? paintBridge() : clearInterval(poll),10000)
    side.onclick = async e => {
      const btn = e.target.closest('button')
      if (!btn) return
      try {
        if (btn.dataset.side === 'toggle') {
          const off = root.dataset.side !== 'off'
          if (off) { root.dataset.side = 'off'; localStorage.setItem(SIDE_KEY,'1') } else { delete root.dataset.side; localStorage.removeItem(SIDE_KEY) }
          btn.setAttribute('aria-expanded',String(!off))
          return
        }
        const w = (s.workflows || []).find(x => x.id === (btn.dataset.wf || btn.dataset.wfrun))
        if (!w || !code) return
        if (btn.dataset.wf) return await ctx.copy(buildCommand(w,code,s,null))
        btn.disabled = true
        try { await sendBridge(ctx,w,code,subject); paintBridge() } finally { btn.disabled = false }
      } catch (err) { ctx.toast(err.message) }
    }
    const paintSide = () => {
      const tag = side.querySelector('.sd-st-tag')
      if (tag) tag.innerHTML = stateTag(status)
      side.querySelector('.sd-flows').innerHTML = flowsHtml()
      for (const small of tree.querySelectorAll(`small[data-oc="${CSS.escape(subject.code)}"]`)) small.textContent = ownerDetail(subject)
    }
    const stateSelect = side.querySelector('select[data-side=state]')
    if (stateSelect) stateSelect.onchange = async () => {
      const value = stateSelect.value
      if (!s.writable) { stateSelect.value = status || ''; return ctx.toast('当前分支只读，无法修改状态') }
      const prev = status
      try {
        flushHook().catch(() => {})
        const item = ctx.s.items.find(x => x.code === subject.code) || subject
        await ctx.save({op:'upsert',item:{...item,status:value}},{render:false})
        status = value
        subject = {...item,status:value}
        paintSide()
        ctx.toast(`${subject.code} 状态已改为「${states.get(value) || value}」`)
      } catch (err) {
        ctx.toast(err.message)
        status = prev
        if (stateSelect.isConnected) stateSelect.value = status || ''
      }
    }
  }

  if (!path) {
    tree.textContent = '暂无文件'
    if (assetHost) tree.append(assetHost)
    panel.innerHTML = `<div class="sd-empty">${knowledge ? '请先创建项目，再维护项目知识。' : '创建项目或分配需求后，可在这里查看文档。'}</div>`
    return
  }
  const owner = ownerOf(path)
  const local = owner?.type === 'project' ? owner : projects.find(x => x.code === owner?.projectIds?.[0])
  const tpl = [local && dir(local.path)+'templates/'+base(path), globalTemplates+base(path)].find(p => p && p !== path && exists(p))
  let created = exists(path)
  const initial = body(created ? files[path] : tpl ? files[tpl] : '')
  const managed = !created || files[path].match(front)?.[0].split(/\r?\n/).includes('specflow: 1')
  const writable = s.writable && managed && path.endsWith('.md') && (templates || ['ar','issue'].includes(owner?.type) || (local && dir(path) === dir(local.path)+'spec/'))
  const caption = [owner?.title,filename(path)].filter(Boolean).join(' / ')
  const tool = (id,label,key = '',cls = '') => `<button type="button" data-action="${id}" class="${cls}">${key ? icon(key) : ''}${label}</button>`
  panel.innerHTML = `<div class="sd-head"><div class="sd-location"><h2>${esc(caption)}</h2><div class="sd-path">${esc(path)}</div></div>${copy(path,filename(path))}<div class="sd-actions"></div></div><div class="sd-content"></div>`
  const actions = panel.querySelector('.sd-actions'), content = panel.lastElementChild
  let draft, saving = null, dirty = false, discard = false, timer, shown = initial, lastText = initial
  function view() {
    draft = null
    dirty = false
    actions.innerHTML = (['ar','project'].includes(owner?.type) ? tool('skills','技能') : '') +
      ((s.workflows || []).length ? `<span style="position:relative;display:inline-flex"><button type="button" data-action="cmd">复制指令</button></span>` : '') +
      (writable ? tool('edit',created?'编辑':'创建','edit','sd-main') : `<small>${managed ? '只读' : '非受管文档 · 只读'}</small>`)
    const hint = !created && tpl ? `模板预览 · ${tpl}` : templates ? '项目模板优先于全局同名模板' : ''
    content.innerHTML = `${hint ? `<div class="sd-hint">${esc(hint)}</div>` : ''}<article class="sd-md"></article>`
    if (shown) markdown(content.lastElementChild,shown,esc)
    else content.lastElementChild.innerHTML = `<div class="sd-empty">${created ? '正文为空' : writable ? '尚未创建，点击「创建」开始编写。' : '尚未创建'}</div>`
  }
  const stamp = () => new Date().toTimeString().slice(0,8)
  function setStatus(kind, msg = '') {
    const box = actions.querySelector('.sd-st')
    if (!box) return
    box.dataset.state = kind
    if (kind === 'error') {
      box.innerHTML = `<button type="button" data-action="retry" title="${esc(msg)}">保存失败（点击重试）</button>`
      return
    }
    box.textContent = kind === 'dirty' ? '未保存…' : kind === 'saving' ? '保存中…' : kind === 'saved' ? `已保存 ${stamp()}` : created ? '编辑中' : '新建中'
  }
  function schedule() {
    clearTimeout(timer)
    timer = setTimeout(() => flush().catch(() => {}),1200)
  }
  function flush(force = false) {
    clearTimeout(timer)
    if (!draft || !writable) return Promise.resolve(true)
    if (saving) return saving.then(() => flush(force))
    if (!dirty && !force) return Promise.resolve(true)
    let text
    try { text = draft.read() } catch (err) { setStatus('error',err.message); ctx.toast(err.message); return Promise.resolve(false) }
    if (!force && text === lastText) { dirty = false; setStatus('saved'); return Promise.resolve(true) }
    setStatus('saving')
    return saving = (async () => {
      try {
        await ctx.save({op:'doc',path,text},{render:false})
        lastText = shown = text
        created = true
        if (draft && root.isConnected) {
          try { dirty = draft.read() !== text } catch { dirty = true }
          setStatus(dirty ? 'dirty' : 'saved')
          if (dirty) schedule()
        } else dirty = false
        return true
      } catch (err) {
        dirty = true
        if (root.isConnected) { setStatus('error',err.message); ctx.toast(`保存失败：${err.message}`) }
        return false
      } finally { saving = null }
    })()
  }
  flushHook = flush
  function leave() {
    if (!draft || discard || (!saving && !dirty)) return true
    return flush().then(ok => ok || (discard = confirm('自动保存失败，当前修改尚未保存，确定放弃并离开？')))
  }
  function edit() {
    if (draft) return
    actions.innerHTML = `<span class="sd-st" role="status"></span>` +
      (tpl ? tool('apply','套用模板','template') : '') + tool('done','完成') + tool('save','保存','save','sd-main')
    if (tpl) actions.querySelector('[data-action=apply]').title = tpl
    actions.lastElementChild.title = '立即保存 (Ctrl+S)'
    lastText = shown
    dirty = false
    draft = editor(content,shown,ctx,() => { dirty = true; setStatus('dirty'); schedule() },
      assetOwner ? {assets:async () => {
        try { return (await ctx.api('assetsList',{code:assetOwner.code})).assets }
        catch { return [] }
      }} : undefined)
    setStatus('idle')
    ctx.setGuard(leave)
  }
  content.addEventListener('focusout',e => {
    if (draft && !content.contains(e.relatedTarget) && actions.querySelector('.sd-st')?.dataset.state !== 'error') flush().catch(() => {})
  })
  async function done() {
    if (!(await flush())) {
      if (!confirm('保存失败，当前修改尚未保存，确定放弃并退出编辑？')) return
      discard = true
    }
    clearTimeout(timer)
    ctx.setGuard(null)
    view()
    actions.lastElementChild.focus()
  }
  document.addEventListener('visibilitychange',function hide() {
    if (!root.isConnected) return document.removeEventListener('visibilitychange',hide)
    if (document.hidden && draft && dirty) flush().catch(() => {})
  })
  tree.onclick = e => {
    const btn = e.target.closest('button')
    if (btn?.hasAttribute('aria-expanded')) {
      const children = btn.parentElement.nextElementSibling
      children.hidden = !children.hidden
      btn.setAttribute('aria-expanded',!children.hidden)
      if (btn.dataset.folder != null && !hits) folds.set(btn.dataset.folder,!children.hidden)
    } else if (btn?.dataset.sres) {
      assetDialog(ctx,assetsBase+btn.dataset.sres,btn.dataset.sres)
    } else if (btn?.dataset.file && btn.dataset.file !== path) {
      const file = btn.dataset.file
      ctx.go(page,ownerOf(file)?.code || ctx.code,file)
    }
  }
  tree.ondblclick = e => {
    const file = e.target.closest('button')?.dataset.file
    if (!file) return
    if (file === path) { if (writable && !draft) edit() }
    else { pendingEdit = file; ctx.go(page,ownerOf(file)?.code || ctx.code,file) }
  }
  if (picker) root.querySelector('select').onchange = e => {
    const code = e.target.value
    if (ctx.go(page,code,`projects/${code}/spec/index.md`) === false) e.target.value = project.code
  }
  root.onclick = async e => {
    const chip = e.target.closest('a.sd-chip')
    if (chip) {
      e.preventDefault()
      if (chip.closest('[contenteditable=true]')) return
      const href = decodeURIComponent(chip.getAttribute('href') || '')
      if (href.startsWith('assets/')) assetDialog(ctx,dir(path)+href.slice(7),href)
      return
    }
    const btn = e.target.closest('button')
    if (!btn) return
    try {
      if (btn.dataset.copy) return await ctx.copy(absolute(btn.dataset.copy))
      switch (btn.dataset.action) {
        case 'skills': return ctx.go('skills',owner.code)
        case 'cmd': {
          const host = btn.parentElement
          if (host.querySelector('.sd-cmdmenu')) { host.querySelector('.sd-cmdmenu').remove(); return }
          const menu = document.createElement('div')
          menu.className = 'sd-cmdmenu'
          menu.setAttribute('role','menu')
          menu.style.cssText = 'position:absolute;top:calc(100% + 4px);right:0;z-index:30;min-width:220px;padding:4px;display:flex;flex-direction:column;gap:2px;background:var(--surface,#fff);border:1px solid var(--line,#e3e8f4);border-radius:8px;box-shadow:var(--shadow,0 5px 16px #20376220)'
          for (const w of s.workflows || []) {
            const item = document.createElement('button')
            item.type = 'button'
            item.setAttribute('role','menuitem')
            item.style.cssText = 'text-align:left;white-space:nowrap'
            item.innerHTML = `<small>${esc(w.stage)} · ${esc(w.id)}</small>${esc(w.title)}`
            item.onclick = async ev => {
              ev.stopPropagation()
              menu.remove()
              try {
                await ctx.copy(buildCommand(w, owner?.code || '<编号>', s, null))
                ctx.toast(`已复制 /sf ${w.id} ${owner?.code || '<编号>'} 指令`)
              } catch (err) { ctx.toast(err.message) }
            }
            menu.append(item)
          }
          host.append(menu)
          const closer = ev => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('click',closer) } }
          setTimeout(()=>document.addEventListener('click',closer))
          return
        }
        case 'edit': return edit()
        case 'done': return await done()
        case 'retry': case 'save': {
          if (!(await flush(btn.dataset.action === 'save' && !created))) return
          ctx.toast('已保存')
          return
        }
        case 'apply':
          if (confirm(`用 ${tpl} 替换当前正文？保存后生效。`)) draft.replace(body(files[tpl]))
      }
    } catch (err) { ctx.toast(err.message) }
  }
  root.onkeydown = e => {
    if (!draft || e.isComposing) return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      flush(!created).then(ok => ok && ctx.toast('已保存')).catch(err => ctx.toast(err.message))
    } else if (e.key === 'Escape') done()
  }
  view()
  if (pendingEdit === path) { pendingEdit = null; if (writable) edit() }
  pendingEdit = null
  const current = tree.querySelector('[aria-current]')
  if (current) tree.scrollTop = current.getBoundingClientRect().top-tree.getBoundingClientRect().top-tree.clientHeight/2
}
