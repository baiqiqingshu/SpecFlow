const base = path => path.split('/').pop()
const dir = path => path.slice(0, path.lastIndexOf('/') + 1)

const globalTemplates = '.specflow/templates/'
const resultNames = {passed:'通过', failed:'失败', blocked:'阻塞'}
const body = text => (text || '').replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '')

// Only emit known markup; never interpret HTML from repository files.
function markdown(text, esc) {
  const inline = str => esc(str).replace(/`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_, code, bold, label, url) => code ? `<code>${code}</code>` : bold ? `<strong>${bold}</strong>` : `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
  const lines = text.split(/\r?\n/), out = []
  const cells = line => line.trim().replace(/^\||\|$/g,'').split('|').map(x => x.trim())
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], heading = line.match(/^(#{1,6})\s+(.+)/)
    if (/^```/.test(line)) {
      const block = []
      while (++i < lines.length && !/^```/.test(lines[i])) block.push(lines[i])
      out.push(`<pre>${esc(block.join('\n'))}</pre>`)
    } else if (heading) {
      const n = heading[1].length
      out.push(`<h${n}>${inline(heading[2])}</h${n}>`)
    } else if (line.includes('|') && lines[i+1]?.includes('|') && cells(lines[i+1]).every(x => /^:?-{3,}:?$/.test(x))) {
      const row = (str, tag) => `<tr>${cells(str).map(c => `<${tag}>${inline(c)}</${tag}>`).join('')}</tr>`
      out.push('<table>', row(line,'th')); i++
      while (lines[i+1]?.includes('|')) out.push(row(lines[++i],'td'))
      out.push('</table>')
    } else if (/^>/.test(line)) out.push(`<blockquote>${inline(line.slice(1))}</blockquote>`)
    else if (/^---+$/.test(line)) out.push('<hr>')
    else out.push(`<div>${inline(line.replace(/^\s*[-*+] /,'• ')) || '<br>'}</div>`)
  }
  return out.join('')
}

export function render(el, ctx) {
  const {s, page, esc} = ctx
  const root = document.createElement('section')
  root.className = 'sf-docs'
  el.replaceChildren(root)
  const items = s.items || [], files = s.files || {}
  const byCode = new Map(items.map(x => [x.code,x]))
  const projects = items.filter(x => x.type === 'project')
  const ars = items.filter(x => x.type === 'ar')
  const selected = byCode.get(ctx.code)
  const paths = Object.keys(files).filter(p => /\.md$/i.test(p) && !p.startsWith('users/')).sort()
  const safe = val => esc(String(val ?? ''))
  const readonly = s.writable ? '' : 'disabled'
  const option = (value, label, current) => `<option value="${safe(value)}" ${value === current ? 'selected' : ''}>${safe(label)}</option>`
  const name = x => `${x.code} · ${x.title || ''}`
  const empty = msg => `<div class="sd-empty">${safe(msg)}</div>`
  const actions = []
  const button = (label, fn, cls='', disabled='') => `<button type="button" class="${cls}" data-do="${actions.push(fn)-1}" ${disabled}>${safe(label)}</button>`
  const projectRoot = code => dir(byCode.get(code)?.path || '')
  const copy = path => button('复制路径', () => {
    const sep = s.root.includes('\\') ? '\\' : '/'
    return ctx.copy(s.root.replace(/[\\/]+$/, '') + sep + path.replaceAll('/', sep))
  }, '', path && s.root ? '' : 'disabled')
  root.addEventListener('click', async event => {
    const btn = event.target.closest('[data-do]')
    if (!btn) return
    try { await actions[btn.dataset.do](btn) } catch (err) { ctx.toast(err.message) }
  })
  function modal(title, content, submit) {
    const dialog = document.createElement('dialog')
    dialog.innerHTML = `<form><header><strong>${safe(title)}</strong>${button('关闭',()=>dialog.close())}</header>${content}${submit ? '<footer><button class="sd-main" type="submit">保存</button></footer>' : ''}</form>`
    root.append(dialog)
    dialog.onclose = () => dialog.remove()
    dialog.querySelector('form').onsubmit = async e => {
      e.preventDefault()
      if (!submit || !s.writable) return
      const save = dialog.querySelector('[type=submit]')
      save.disabled = true
      try { await submit(new FormData(e.target)); dialog.close() }
      catch (err) { ctx.toast(err.message); save.disabled = false }
    }
    dialog.showModal()
    return dialog
  }
  function header(title, tools) {
    return `<header><h2>${title}</h2>${!s.writable ? '<small>只读</small>' : ''}<span class="sd-fill"></span>${tools}</header>`
  }
  const field = (label, key, value='', rows=0, required=false) => `<label>${label}${rows ? `<textarea name="${key}" rows="${rows}" ${required?'required':''}>${safe(value)}</textarea>` : `<input name="${key}" value="${safe(value)}" ${required?'required':''}>`}</label>`
  const select = (label,key,options) => `<label>${label}<select name="${key}" required>${options}</select></label>`
  function upsert(item) {
    if (!item.title.trim() || !item.steps.trim() || !item.expected.trim()) throw Error('标题、操作步骤和预期结果不能为空')
    return ctx.save({op:'upsert',item})
  }
  const currentCase = selected?.type === 'run' ? byCode.get(selected.parent) : selected
  const ar = currentCase?.type === 'case' ? byCode.get(currentCase.parent) : currentCase?.type === 'ar' ? currentCase : null
  const project = selected?.type === 'project' ? selected.code : ar?.projectIds?.[0] || projects[0]?.code || ''
  if (page === 'cases') return cases()
  documents()

  function documents() {
    const templates = page === 'templates', knowledge = page === 'knowledge'
    const prefix = projectRoot(project)
    const projectTemplates = prefix + 'templates/'
    const isTemplate = p => p.startsWith(globalTemplates) || /^projects\/[^/]+\/templates\//.test(p)
    const list = paths.filter(p => templates ? isTemplate(p) : knowledge ? p.startsWith(prefix+'spec/') : !isTemplate(p))
    const labels = { 'index.md':'概览', 'rules.md':'规则', 'debt.md':'技术债务', 'evolution.md':'演进' }
    if (templates) {
      const names = [...Object.keys(labels), 'requirement.md','design.md','delivery.md']
      for (const folder of [globalTemplates,...projects.map(x=>projectRoot(x.code)+'templates/')]) {
        for (const file of names) if (!list.includes(folder+file)) list.push(folder+file)
      }
    }
    if (knowledge && project) for (const key of Object.keys(labels)) {
      const p = prefix+'spec/'+key
      if (!list.includes(p)) list.push(p)
    }
    const targetDir = ar?.path ? dir(ar.path) : prefix+'spec/'
    const path = list.includes(ctx.path) ? ctx.path : list.find(p => p === targetDir+'requirement.md') || list.find(p => p.startsWith(templates ? projectTemplates : targetDir)) || list[0]
    const owner = ars.find(x => x.path && dir(x.path) === dir(path || ''))
    const code = knowledge ? project : owner?.code || ctx.code
    const go = p => ctx.go(page, knowledge ? project : ctx.code, p)
    const templateFor = p => {
      const id = p.match(/^projects\/([^/]+)\//)?.[1] || ars.find(x => x.path && dir(x.path) === dir(p))?.projectIds?.[0]
      return [projectRoot(id)+'templates/'+base(p), globalTemplates+base(p)].find(t => Object.hasOwn(files,t))
    }
    function edit(p, initial) {
      const tpl = templates ? (p.startsWith('projects/') && Object.hasOwn(files,globalTemplates+base(p)) && globalTemplates+base(p)) : templateFor(p)
      const content = initial ?? (Object.hasOwn(files,p) ? body(files[p]) : body(files[tpl]))
      const dialog = modal(p, `${tpl ? `<header><small>${safe(tpl)}</small>${button('套用模板',()=>{ if (!area.value || confirm('用模板替换当前编辑内容？')) area.value = body(files[tpl]) })}</header>` : ''}${field('Markdown','text',content,18)}<article class="sd-md" hidden></article>${button('切换预览',()=>{
        const preview = dialog.querySelector('article')
        preview.innerHTML = markdown(area.value,safe)
        preview.hidden = !preview.hidden
        area.parentElement.hidden = !preview.hidden
      })}`, async data => {
        await ctx.save({op:'doc',path:p,text:data.get('text')})
        ctx.go(page,code,p)
      })
      const area = dialog.querySelector('textarea')
    }
    function tree(entries, depth=0) {
      const groups = new Map()
      for (const p of entries) {
        const key = p.split('/')[depth]
        if (!groups.has(key)) groups.set(key,[])
        groups.get(key).push(p)
      }
      return [...groups].map(([key,group]) => {
        const p = group[0]
        if (depth === p.split('/').length-1) return button(knowledge && labels[key] || (templates && !Object.hasOwn(files,p) ? key + ' · 未创建' : key),()=>go(p),'sd-leaf'+(path===p?' sd-active':''))
        return `<details ${group.includes(path)||depth<1?'open':''}><summary>${safe(key)}</summary>${tree(group,depth+1)}</details>`
      }).join('')
    }
    const projectPicker = `<select aria-label="项目">${projects.map(x=>option(x.code,name(x),project)).join('')}</select>`
    const tools = knowledge ? projectPicker : templates ? '<small>项目模板优先于全局同名模板 · 选择未创建项即可新建</small>' : ''
    const tpl = path && !templates && templateFor(path)
    root.innerHTML = header(knowledge?'项目知识':templates?'文档模板':'项目文档', tools) + `<div class="sd-layout"><aside>${list.length ? tree(list,knowledge?3:0) : empty('暂无文件')}</aside><section class="sd-panel">${!path ? empty('暂无可查看的文档') : `<header><span class="sd-path">${safe(path)}</span>${owner ? button('技能',()=>ctx.go('skills',owner.code)) : ''}${copy(path)}${button(Object.hasOwn(files,path)?'编辑':'创建',()=>edit(path),'sd-main',readonly)}</header>${tpl && !Object.hasOwn(files,path)?`<small>模板预览 · ${safe(tpl)}</small>`:''}<article class="sd-md">${markdown(body(files[path] ?? files[tpl]),safe)||empty('暂无内容')}</article>`}</section></div>`
    if (knowledge) root.querySelector('select').onchange = e => ctx.go(page,e.target.value,projectRoot(e.target.value)+'spec/index.md')
  }
  function cases() {
    const tests = items.filter(x=>x.type==='case')
    const runs = items.filter(x=>x.type==='run')
    const criteria = a => a.ac || []
    const children = a => tests.filter(t=>t.parent===a.code)
    const covered = (a,ac) => children(a).some(t=>t.acIds?.includes(ac.code))
    const total = ars.flatMap(criteria).length
    const count = ars.reduce((sum,a)=>sum+criteria(a).filter(ac=>covered(a,ac)).length,0)
    function editCase(a, test={}) {
      const checks = criteria(a).map(ac=>`<label class="sd-check"><input type="checkbox" name="acIds" value="${safe(ac.code)}" ${test.acIds?.includes(ac.code)?'checked':''}>${safe(name(ac))}</label>`).join('')
      modal(`${test.id?'编辑':'新建'}用例 · ${name(a)}`,
        field('标题','title',test.title,0,true)+field('模块','module',test.module)+
        (checks ? `<fieldset><legend>覆盖验收条件</legend>${checks}</fieldset>` : '')+
        field('操作步骤','steps',test.steps,4,true)+field('预期结果','expected',test.expected,3,true)+field('示例','example',test.example,3),
        data=>upsert({...(test.id ? {id:test.id,code:test.code} : {}),...Object.fromEntries(data),type:'case',parent:a.code,acIds:data.getAll('acIds')}))
    }
    function record(t) {
      modal(`记录执行 · ${name(t)}`,
        field('标题','title',`${t.title} · ${new Date().toLocaleString()}`,0,true)+
        field('操作步骤','steps',t.steps,4,true)+field('预期结果','expected',t.expected,3,true)+
        select('结果','result',Object.entries(resultNames).map(([v,l])=>option(v,l)).join(''))+
        field('执行证据 / 说明','evidence','',5),
        data=>upsert({...Object.fromEntries(data),type:'run',parent:t.code}))
    }
    function show(t, example=false) {
      const sections = example ? [['示例',t.example]] : [['操作步骤',t.steps],['预期结果',t.expected],['覆盖验收条件',t.acIds?.join('、')]]
      modal(name(t),sections.map(([key,val])=>`<strong>${key}</strong><pre>${safe(val||'暂无')}</pre>`).join('')+copy(t.path))
    }
    function row(a,t) {
      const history = runs.filter(r=>r.parent===t.code)
      const records = history.map(r=>`<tr class="sd-run" hidden><td colspan="2">${safe(name(r))}</td><td><span class="sd-tag" data-result="${safe(r.result)}">${safe(resultNames[r.result]||r.result)}</span></td><td class="sd-proof">${safe(r.evidence)}</td><td>${copy(r.path)}</td></tr>`).join('')
      return `<tr><td>${button(name(t),()=>show(t),'sd-link')}</td><td>${safe(t.module||'—')}</td><td>${safe(t.acIds?.join('、')||'—')}</td><td>${button(`执行 ${history.length} 条`,btn=>{
        let tr = btn.closest('tr').nextElementSibling
        while (tr?.classList.contains('sd-run')) { tr.hidden = !tr.hidden; tr = tr.nextElementSibling }
      },'',history.length?'':'disabled')}</td><td><div class="sd-tools">${button('示例',()=>show(t,true))}${button('编辑',()=>editCase(a,t),'',readonly)}${button('记录执行',()=>record(t),'sd-main',readonly)}${copy(t.path)}</div></td></tr>${records}`
    }
    function group(a) {
      const list = children(a), ac = criteria(a)
      const tags = ac.map(c=>`<span class="sd-tag ${covered(a,c)?'':'sd-gap'}" title="${safe(c.title)}">${safe(c.code)} · ${covered(a,c)?'已覆盖':'未覆盖'}</span>`).join('')
      return `<details class="sd-panel" ${!ar||ar===a?'open':''}><summary>${safe(name(a))} <small>${list.length} 用例 · AC ${ac.filter(c=>covered(a,c)).length}/${ac.length}</small></summary><header>${tags}<span class="sd-fill"></span>${button('需求文档',()=>ctx.go('docs',a.code))}${button('新建用例',()=>editCase(a),'sd-main',readonly)}</header>${list.length?`<div class="sd-scroll"><table><thead><tr><th>用例 / 标题</th><th>模块</th><th>覆盖 AC</th><th>执行记录</th><th>操作</th></tr></thead><tbody>${list.map(t=>row(a,t)).join('')}</tbody></table></div>`:empty('尚未添加用例')}</details>`
    }
    root.innerHTML = header('测试用例',`<small>${tests.length} 用例 · ${runs.length} 次执行</small><span class="sd-tag">验收覆盖 ${count}/${total}${total?' · '+Math.round(count/total*100)+'%':''}</span>`) + (ars.map(group).join('') || empty('请先创建 AR 需求'))
  }
}

