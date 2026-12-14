const results = {passed:'通过', failed:'失败', blocked:'阻塞'}
const types = {project:'项目', ir:'IR', sr:'SR', ar:'AR', case:'用例'}
const limit = 8 * 1024 * 1024
const list = value => Array.isArray(value) ? value : []
const name = item => [item.code, item.title].filter(Boolean).join(' · ')
const files = item => list(item.attachments).filter(f => f?.id && f.name)
const size = n => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 / 1024).toFixed(2)} MiB`
const icons = {
  table:'M3 4h18v16H3zM3 9h18M3 14h18M10 9v11', tree:'M2 9h6v6H2zM16 3h6v6h-6zM16 15h6v6h-6zM8 12h4M16 6h-4v12h4',
  add:'M5 12h14M12 5v14', minus:'M5 12h14', close:'M6 6l12 12M6 18L18 6', copy:'M9 9h12v12H9zM15 6V3H3v12h3',
  edit:'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4', run:'M7 4l12 8-12 8z', doc:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4',
  upload:'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5', download:'M12 3v13M7 11l5 5 5-5M4 15v5h16v-5',
  expand:'M5 9l7-6 7 6M5 15l7 6 7-6', fold:'M5 3l7 6 7-6M5 21l7-6 7 6', check:'M4 12l5 5L20 6'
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
    const expected = {sr:'ir',ar:'sr',case:'ar',run:'case'}[x.type]
    if (!expected) continue
    const owner = parent(x,expected)
    if (!owner) { if (x.type !== 'case') skipped++; continue }
    const p = x.type === 'case' && x.parentCase && !invalid.has(x) ? index.get(x.parentCase) : owner
    if (!children.has(p)) children.set(p,[])
    children.get(p).push(x)
  }
  const below = x => children.get(x) || []
  const history = t => below(t).filter(x=>x.type === 'run')
  const irOf = a => parent(parent(a,'sr'),'ir')
  return {index,ars,stats,invalid,skipped,below,history,irOf,irs:ofType('ir'),projects:ofType('project')}
}

let restoring

export function render(el,ctx) {
  const {s,esc} = ctx
  const root = document.createElement('section')
  root.className = 'sf-cases'
  el.replaceChildren(root)
  const {index,ars,stats,invalid,skipped,below,history,irOf,irs,projects} = indexCases(s.items)
  const safe = v => esc(String(v ?? ''))
  const readonly = !s.writable
  const selected = index.get(ctx.code)
  const current = selected?.type === 'run' ? index.get(selected.parent) : selected
  const ar = current?.type === 'case' ? index.get(current.parent) : current?.type === 'ar' ? current : null
  const restore = restoring && restoring.root === s.root && restoring.branch === s.branch && restoring.code === ctx.code ? restoring : null
  restoring = null
  let scope = restore ? index.get(restore.scope) : ['ir','project'].includes(selected?.type) ? selected : undefined
  let tree = restore ? restore.tree : !!scope
  let target = restore ? index.get(restore.target) : ar ? current : null
  if (restore?.previous) target = stats.get(target)?.tests.find(t=>!restore.previous.has(t.code)) || target
  const folded = new Set(restore?.folded)
  const locations = new Map()
  const option = (v,label,value) => `<option value="${safe(v)}" ${v===value?'selected':''}>${safe(label)}</option>`
  const empty = msg => `<div class="sc-empty">${safe(msg)}</div>`
  const button = (action,label,item,svg='',cls='',disabled=false,attrs='') => `<button type="button" data-action="${action}" data-code="${safe(item?.code)}" class="${cls}" ${disabled?'disabled':''} ${attrs}>${icon(svg)}${safe(label)}</button>`
  const copy = x => button('copy','复制路径',x,'copy','',!x.path || !s.root)
  const create = a => button('new','新建用例',a,'add','sc-primary',readonly)
  const controls = (t,inline=false) => button('edit','编辑',t,'edit','',readonly) + button('record','记录执行',t,'run',inline?'':'sc-primary',readonly) + copy(t)
  const owner = x => x?.type === 'case' ? index.get(x.parent) : x
  const warn = t => invalid.has(t) ? '<span class="sc-tag sc-gap">上级异常</span>' : ''
  const text = (title,value) => `<section><h3>${title}</h3><pre>${safe(value || '暂无')}</pre></section>`
  const feedback = err => {
    const alert = root.querySelector('dialog[open] [role=alert]')
    if (alert) alert.textContent = err.message
    else ctx.toast(err.message)
  }

  function row(t) {
    const runs = history(t), count = files(t).length
    const records = runs.map(r=>`<tr class="sc-run" hidden><td colspan="2">${safe(name(r))}</td><td><span class="sc-tag" data-result="${safe(r.result)}">${safe(results[r.result] || r.result)}</span></td><td class="sc-proof">${safe(r.evidence || '—')}</td><td>${copy(r)}</td></tr>`).join('')
    return `<tr data-case="${safe(t.code)}"><td>${button('show',name(t),t,'','sc-link')}${warn(t)}${t.parentCase ? `<small>上级 · ${safe(t.parentCase)}</small>` : ''}</td>
      <td>${safe(t.module || '—')}</td><td>${safe(list(t.acIds).join('、') || '—')}</td>
      <td>${button('history',`执行 ${runs.length} 条`,t,'','',!runs.length,'aria-expanded="false"')}</td>
      <td><div class="sc-tools">${button('example',count ? `示例 · ${count} 附件` : '示例',t,'doc')}${controls(t,true)}</div></td></tr>${records}`
  }
  function group(a) {
    const {tests,ac,covered,count} = stats.get(a)
    const tags = ac.map(c=>`<span class="sc-tag ${covered.has(c.code)?'':'sc-gap'}" title="${safe(c.title)}">${safe(c.code)} · ${covered.has(c.code)?'已覆盖':'未覆盖'}</span>`).join('')
    return `<details class="sc-panel" data-ar="${safe(a.code)}" ${!target || owner(target)===a ? 'open' : ''}>
      <summary>${safe(name(a))}<small>${tests.length} 用例 · AC ${count}/${ac.length}</small></summary>
      <div class="sc-tools sc-actions">${tags || '<small>暂无验收条件</small>'}<span class="sc-fill"></span>${button('map','树中定位',a,'tree','',!irOf(a) && scope?.type!=='project')}${button('docs','需求文档',a,'doc')}${create(a)}</div>
      ${tests.length ? `<div class="sc-scroll" tabindex="0" role="region" aria-label="${safe(a.code)} 用例"><table><thead><tr><th>用例 / 标题</th><th>模块</th><th>覆盖 AC</th><th>执行记录</th><th>操作</th></tr></thead><tbody>${tests.map(row).join('')}</tbody></table></div>` : empty('尚未添加用例')}
    </details>`
  }

  function drawTree(area,visible) {
    if (!scope) { area.innerHTML = empty('请先创建 IR 或项目'); return }
    const linked = new Set(visible)
    const unmatched = visible.filter(a=>!irOf(a))
    for (const a of visible) { linked.add(index.get(a.parent)); linked.add(irOf(a)) }
    const branches = x => {
      if (x.type === 'project') return [...irs.filter(ir=>linked.has(ir)),...unmatched]
      return below(x).filter(c=>c.type !== 'run' && (scope.type !== 'project' || c.type === 'case' || linked.has(c)))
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
      const kids = branches(x), isAR = x.type === 'ar', test = x.type === 'case'
      const li = document.createElement('li')
      const open = !folded.has(x.code)
      const toggle = kids.length ? button('toggle','',x,open?'minus':'add','sc-toggle',false,`aria-expanded="${open}" aria-label="切换 ${safe(x.code)} 下级"`) : ''
      const count = test ? files(x).length : 0
      const info = isAR ? `${stats.get(x).tests.length} 用例` : test ? `${history(x).length} 次执行${count ? ` · ${count} 附件` : ''}` : `${kids.length} 下级`
      const label = test ? '查看用例详情' : isAR ? '定位用例表格' : '查看详情'
      li.innerHTML = `<div class="sc-node" data-kind="${x.type}"><button type="button" class="sc-title" data-action="node" data-code="${safe(x.code)}" title="${safe(name(x))} · ${label}">
        <small><b>${types[x.type]}</b>${safe(x.code)}</small><strong>${safe(x.title || '未命名')}</strong><small>${info}${warn(x)}</small></button>
        ${isAR ? button('new','',x,'add','sc-quick',readonly,'aria-label="新建用例" title="新建用例"') : ''}${toggle}</div>`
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

  function paint(focus='') {
    locations.clear()
    if (tree && !scope) scope = irOf(owner(target)) || irs[0] || projects[0]
    const visible = ars.filter(a=>!scope || (scope.type==='ir' ? irOf(a)===scope : list(a.projectIds).includes(scope.code)))
    const groups = visible.map(a=>stats.get(a)), tests = groups.flatMap(g=>g.tests)
    const total = groups.reduce((n,g)=>n+g.ac.length,0), count = groups.reduce((n,g)=>n+g.count,0)
    const runs = tests.reduce((n,t)=>n+history(t).length,0)
    const options = (label,items) => items.length ? `<optgroup label="${label}">${items.map(x=>option(x.code,`${label} · ${name(x)}`,scope?.code)).join('')}</optgroup>` : ''
    const selectedLabel = 'HTMLSelectedContentElement' in window && CSS.supports('appearance','base-select')
      ? '<button type="button"><selectedcontent></selectedcontent></button>' : ''
    const mode = (key,label,active) => button(key,label,null,key,'',false,`aria-pressed="${active}"`)
    root.innerHTML = `<header class="sc-tools"><h2>用例概览</h2>${readonly?'<small>只读</small>':''}<small>${tests.length} 用例 · ${runs} 次执行</small>
      <span class="sc-tag">验收覆盖 ${count}/${total}${total?' · '+Math.round(count/total*100)+'%':''}</span><span class="sc-fill"></span>
      <div class="sc-switch" role="group" aria-label="用例视图">${mode('table','表格',!tree)}${mode('tree','思维导图',tree)}</div></header>
      <div class="sc-tools sc-bar"><label>${tree?'根节点':'范围'}<select ${tree && !irs.length && !projects.length?'disabled':''}>${selectedLabel}${tree?'':option('','全部 AR',scope?.code || '')}${options('IR',irs)}${options('项目',projects)}</select></label>
      <span class="sc-fill"></span>${button('expand','全部展开',null,'expand')}${button('fold','全部折叠',null,'fold')}</div>
      ${skipped || invalid.size ? `<div class="sc-warning" role="status">${skipped?`${skipped} 条编号或归属异常，部分层级无法显示。`:''}${invalid.size?`${invalid.size} 条上级用例异常，已平铺至所属 AR。`:''}</div>` : ''}
      <div class="sc-content"></div>`
    const area = root.querySelector('.sc-content'), picker = root.querySelector('select')
    picker.onchange = () => { scope = index.get(picker.value); target = null; folded.clear(); paint('picker') }
    if (tree) drawTree(area,visible)
    else {
      area.innerHTML = visible.map(group).join('') || empty(scope?'当前范围暂无 AR 需求，请切换范围':'请先创建 AR 需求')
      for (const d of area.querySelectorAll('[data-ar]')) locations.set(d.dataset.ar,d.querySelector('summary'))
      for (const tr of area.querySelectorAll('[data-case]')) locations.set(tr.dataset.case,tr.querySelector('.sc-link'))
    }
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

  function modal(title,content,submit) {
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-label',title)
    dialog.innerHTML = `<form><header class="sc-tools"><h2>${safe(title)}</h2>${button('close','关闭',null,'close')}</header>
      <div class="sc-body">${content}</div><footer class="sc-tools"><div role="alert"></div>${submit?`<button type="submit" class="sc-primary">${icon('check')}保存</button>`:''}</footer></form>`
    root.append(dialog)
    dialog.onclose = () => dialog.remove()
    const form = dialog.querySelector('form'), save = form.querySelector('[type=submit]')
    dialog.oncancel = e => { if (form.inert) e.preventDefault() }
    form.onsubmit = async e => {
      e.preventDefault()
      if (!submit || readonly || form.inert) return
      const data = new FormData(form)
      form.inert = true
      save.textContent = '保存中…'
      dialog.querySelector('[role=alert]').textContent = ''
      try { await submit(data); dialog.close() }
      catch (err) { feedback(err) }
      finally { form.inert = false; save.innerHTML = icon('check')+'保存' }
    }
    dialog.showModal()
    return dialog
  }
  const field = (label,key,value='',rows=0,required=false) => `<label>${label}${required?' *':''}${rows ? `<textarea name="${key}" rows="${rows}" ${required?'required':''}>${safe(value)}</textarea>` : `<input name="${key}" value="${safe(value)}" ${required?'required':''} ${key==='title'?'autofocus':''}>`}</label>`
  const steps = t => field('操作步骤','steps',t.steps,4,true)+field('预期结果','expected',t.expected,3,true)
  async function upsert(item,focus,pending) {
    if (!item.title.trim() || !item.steps.trim() || !item.expected.trim()) throw Error('标题、操作步骤和预期结果不能为空')
    const data = {op:'upsert',item}
    if (pending) data.uploads = await Promise.all(pending.map(encode))
    const previous = focus.type === 'ar' ? new Set(stats.get(focus).tests.map(t=>t.code)) : null
    const next = {root:s.root,branch:s.branch,code:ctx.code,tree,scope:scope?.code,target:focus.code,previous,folded}
    restoring = next
    try { await ctx.save(data) }
    catch (err) { if (restoring === next) restoring = null; throw err }
    if (restoring === next) setTimeout(()=>{ if (restoring === next) restoring = null },1000)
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
  function queueFiles(dialog,pending) {
    const drop = dialog.querySelector('.sc-drop'), input = dialog.querySelector('[type=file]')
    const queue = dialog.querySelector('.sc-queue'), status = dialog.querySelector('.sc-status')
    const alert = dialog.querySelector('[role=alert]')
    const total = items => items.reduce((n,file)=>n+file.size,0)
    function update() {
      alert.textContent = ''
      status.textContent = `待上传 ${pending.length} 个 · ${size(total(pending))} / 8 MiB`
      queue.innerHTML = pending.map((file,i)=>`<div class="sc-file">${icon('doc')}<span>${safe(file.name)}</span><small>${size(file.size)}</small><button type="button" data-remove="${i}" aria-label="移除 ${safe(file.name)}">${icon('close')}移除</button></div>`).join('')
    }
    function add(chosen) {
      if (dialog.querySelector('form').inert || !chosen.length) return
      const batch = [...pending,...chosen]
      if (batch.length > 32 || total(batch) > limit) {
        alert.textContent = '本批未添加。单次最多 32 个文件，合计不超过 8 MiB。'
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
  function editCase(a,t={},parentCase=t.parentCase || '') {
    const {tests,ac} = stats.get(a), pending = []
    const excluded = new Set(), stack = [t]
    while (stack.length) {
      const current = stack.pop()
      if (excluded.has(current)) continue
      excluded.add(current)
      for (const child of below(current)) if (child.type === 'case') stack.push(child)
    }
    const parents = tests.filter(x=>!excluded.has(x) && !invalid.has(x))
    const choices = option('','无（直接归属 AR）',parentCase)+parents.map(x=>option(x.code,name(x),parentCase)).join('')
    const checks = ac.map(c=>`<label class="sc-check"><input type="checkbox" name="acIds" value="${safe(c.code)}" ${list(t.acIds).includes(c.code)?'checked':''}>${safe(name(c))}</label>`).join('')
    const dialog = modal(`${t.code?'编辑':'新建'}用例 · ${name(a)}`,
      field('标题','title',t.title,0,true)+`<div class="sc-pair">${field('模块','module',t.module)}<label>上级用例<select name="parentCase">${choices}</select></label></div>`+
      (invalid.has(t)?'<small>原上级关系异常，请重新选择或留空。</small>':'')+
      (checks?`<fieldset><legend>覆盖验收条件</legend>${checks}</fieldset>`:'')+steps(t)+field('示例','example',t.example,3)+
      `<section><h3>示例附件</h3>${attachments(t)}<input type="file" multiple hidden>
      <button type="button" class="sc-drop">${icon('upload')}拖放文件到此处，或点击选择多个文件</button>
      <small>每次最多 32 个，保存后追加，不替换已有附件。</small><div class="sc-status" role="status"></div><div class="sc-queue"></div></section>`,data=>{
        const parentCase = data.get('parentCase')
        if (parentCase !== '' && !parents.some(x=>x.code === parentCase)) throw Error('请选择同一 AR 下的非自身、非下级用例')
        const item = {...(t.code ? {id:t.id,code:t.code} : {}),...Object.fromEntries(data),type:'case',parent:a.code,parentCase,acIds:data.getAll('acIds')}
        return upsert(item,t.code?t:a,pending)
      })
    queueFiles(dialog,pending)
  }
  function show(t,example=false) {
    const details = example ? '' : text('所属 AR',name(owner(t)))+text('上级用例',t.parentCase || '无')+text('模块',t.module)+text('操作步骤',t.steps)+text('预期结果',t.expected)+text('覆盖验收条件',list(t.acIds).join('、'))
    const content = text('示例',t.example)+attachments(t)
    const tools = example ? copy(t) : button('child','新建子用例',t,'add','',readonly || invalid.has(t))+button('locate','定位表格',t,'table')+controls(t)
    modal(name(t),`${details}${content}<div class="sc-tools">${tools}</div>`)
  }
  root.addEventListener('click',async e=>{
    const btn = e.target.closest('[data-action]')
    if (!btn || btn.disabled) return
    const action = btn.dataset.action, x = index.get(btn.dataset.code)
    const dialog = btn.closest('dialog')
    try {
      if (action === 'close') return dialog.close()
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
      if (action === 'show' || action === 'example') return show(x,action==='example')
      if (action === 'toggle') return toggle(btn,btn.getAttribute('aria-expanded')!=='true')
      if (action === 'expand' || action === 'fold') {
        for (const b of root.querySelectorAll('.sc-toggle')) toggle(b,action==='expand')
        for (const d of root.querySelectorAll('details')) d.open = action==='expand'
        return
      }
      if (action === 'node') {
        if (x.type === 'case') return show(x)
        if (x.type !== 'ar') return ctx.go(x.type==='project'?'projects':'needs',x.code)
      }
      if (action === 'docs') return ctx.go('docs',x.code)
      dialog?.close()
      if (action === 'new') return editCase(x)
      if (action === 'edit') return editCase(owner(x),x)
      if (action === 'child') return editCase(owner(x),{},x.code)
      if (action === 'record') return record(x)
      if (action === 'map' || action === 'locate' || action === 'node') {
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
  paint()
}
