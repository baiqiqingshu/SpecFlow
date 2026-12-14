const icons = {
  file:'M5 3h9l5 5v13H5z M14 3v6h5M9 13h6M9 17h4',
  folder:'M2 6V4h8l2 3h10v13H2zM2 10h20',
  arrow:'m9 6 6 6-6 6', copy:'M9 9h12v12H9zM15 6V3H3v12h3',
  edit:'m4 16 12-12a3 3 0 0 1 4 4L8 20l-5 1zM14 6l4 4',
  save:'m4 12 5 5L20 6', template:'M3 4h18v16H3zM3 10h18M10 10v10',
  source:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  bold:'M7 4h6a4 4 0 0 1 0 8H7zm0 8h7a4 4 0 0 1 0 8H7z',
  italic:'M10 4h9M5 20h9M15 4 9 20',
  insertUnorderedList:'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  insertOrderedList:'M10 6h11M10 17h11M3 4l2-1v6m-2 5q4-3 4 0l-4 6h4',
  blockquote:'M10 6Q3 6 3 14v4h7v-7H4M21 6q-7 0-7 8v4h7v-7h-6',
  undo:'M3 11h11a6 6 0 0 1 0 12M3 11l6-6m-6 6 6 6',
  redo:'M21 11H10a6 6 0 0 0 0 12M21 11l-6-6m6 6-6 6',
  trash:'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6',
  upload:'M12 16V4m0 0-5 5m5-5 5 5M4 20h16',
  plus:'M12 5v14M5 12h14',
  move:'M3 7h9M3 12h13M3 17h9m5-5 5 5-5 5M21 12H10',
  download:'M12 4v12m0 0 5-5m-5 5-5-5M4 20h16',
  image:'M3 5h18v14H3zM3 15l5-5 4 4 3-3 6 6M9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0'
}
export const icon = key => `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg>`

function inline(text, esc) {
  return esc(text).replace(/`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+|assets\/[^\s)]+)\)/g,
    (_, code, bold, italic, label, url) => {
      if (code) return `<code>${code}</code>`
      if (bold) return `<strong>${bold}</strong>`
      if (italic) return `<em>${italic}</em>`
      if (url.startsWith('assets/')) return `<a href="${url}" class="sd-chip" title="静态资产">${icon('file')}${label}</a>`
      return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
    })
}

const cells = line => line.trim().replace(/^\||\|$/g,'').split('|').map(x => x.trim())
const endings = /\r\n|\n|\r/g
const tags = {STRONG:'**', B:'**', EM:'*', I:'*', CODE:'`'}

export function markdown(area, text, esc, editing = false) {
  const lines = text.split(endings), breaks = text.match(endings) || []
  const newline = breaks[0] || '\n'
  const original = new Map()
  let list, locked = 0
  area.replaceChildren()
  for (let i = 0; i < lines.length; i++) {
    const start = i, line = lines[i]
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/)
    const prefix = line.match(/^(#{1,6}[ \t]+|> ?|[-+*][ \t]+|\d{1,9}\. +)/)?.[0] || ''
    let tag = 'div', content, protect = true
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[1][0]}{${fence[1].length},}\\s*$`)
      while (i+1 < lines.length && !close.test(lines[i+1])) i++
      tag = 'pre'
      content = esc(lines.slice(start+1,i+1).join('\n'))
      if (i+1 < lines.length) i++
    } else if (line.includes('|') && lines[i+1]?.includes('|') && cells(lines[i+1]).every(x => /^:?-{3,}:?$/.test(x))) {
      const row = (str, cell) => `<tr>${cells(str).map(c => `<${cell}>${inline(c,esc)}</${cell}>`).join('')}</tr>`
      content = `<table><thead>${row(line,'th')}</thead><tbody>`
      i++
      while (lines[i+1]?.includes('|')) content += row(lines[++i],'td')
      content += '</tbody></table>'
    } else if (/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      content = '<hr>'
    } else if (/^(?:\s+\S|>\s*>|[-+*] \[[ xX]\]|\[.*?\]:)|!\[|<[^>]+>|\\\W|\*{3}|``|\[.+\]\[/.test(line)) {
      content = esc(line)
    } else {
      protect = false
      if (prefix.startsWith('#')) tag = 'h'+prefix.trim().length
      else if (prefix.startsWith('>')) tag = 'blockquote'
      else if (prefix) tag = 'li'
      content = inline(line.slice(prefix.length),esc) || '<br>'
    }
    const block = document.createElement(tag)
    block.innerHTML = content
    if (tag === 'li') {
      const type = /^\d/.test(prefix) ? 'ol' : 'ul'
      if (list?.localName !== type) {
        list = document.createElement(type)
        if (type === 'ol') list.start = parseInt(prefix,10)
        area.append(list)
      }
      list.append(block)
    } else {
      list = null
      area.append(block)
    }
    if (editing) {
      if (protect) {
        locked++
        block.contentEditable = 'false'
        block.title = '此部分请切换到 Markdown 源码编辑'
      }
      let raw = line
      for (let j = start; j < i; j++) raw += breaks[j]+lines[j+1]
      original.set(block,{raw, prefix, html:block.innerHTML, parent:block.parentElement, end:breaks[i], protect})
      if (list) original.set(list,{end:breaks[i]})
    }
  }
  if (!editing) return
  return {locked, read:() => serialize(area,original,newline)}
}

function serialize(area, original, newline) {
  for (const [block, old] of original) {
    if (old.protect && (block.parentElement !== area || block.innerHTML !== old.html)) {
      throw Error('复杂内容被移动或删除，请撤销后在源码中修改')
    }
  }
  function walk(parent) {
    let text = '', end = '', pending = false
    for (const node of parent.childNodes) {
      const tag = node.nodeName, old = original.get(node)
      const block = /^(DIV|P|H[1-6]|BLOCKQUOTE|UL|OL|LI|PRE)$/.test(tag)
      if (end || (block && pending)) text += end || newline
      end = ''
      pending = !block
      if (old && node.parentElement === old.parent && node.innerHTML === old.html) text += old.raw
      else if (node.nodeType === Node.TEXT_NODE) text += node.data.replaceAll('\u00a0',' ')
      else if (tag === 'BR') {
        if (node.nextSibling) text += newline
        pending = false
      } else if (Object.hasOwn(tags,tag)) {
        const value = walk(node)
        if (value) text += tags[tag]+value+tags[tag]
      } else if (node.nodeName === 'svg') continue
      else if (tag === 'A' && /^(https?:\/\/|assets\/)/.test(node.getAttribute('href'))) text += `[${walk(node)}](${node.getAttribute('href')})`
      else if (block) {
        if ((tag === 'OL' || tag === 'UL') && parent.closest('ol,ul')) throw Error('请撤销列表缩进，嵌套列表请使用源码编辑')
        let value = walk(node)
        if (tag === 'LI') {
          const ordered = parent.nodeName === 'OL'
          const marker = ordered ? `${parent.start + Array.prototype.indexOf.call(parent.children,node)}. ` : '- '
          value = (old?.parent === parent ? old.prefix : marker) + value
        } else if (/^H[1-6]$/.test(tag)) value = (old?.prefix || '#'.repeat(Number(tag[1]))+' ')+value
        else if (tag === 'BLOCKQUOTE') value = value.replace(/^/gm,old?.prefix || '> ')
        text += value
      } else if (tag === 'SPAN' && !node.style.cssText) text += walk(node)
      else throw Error('检测到无法安全转换的格式，请撤销该操作并改用源码编辑')
      if (block) end = old?.end || newline
    }
    return text
  }
  return walk(area)
}

const isBlock = key => /^(div|h[1-3]|blockquote)$/.test(key)
const formats = [
  ['div','正文','正文'], ['h1','一级标题','H1'], ['h2','二级标题','H2'], ['h3','三级标题','H3'],
  ['bold','粗体 (Ctrl+B)'], ['italic','斜体 (Ctrl+I)'], ['insertUnorderedList','无序列表'],
  ['insertOrderedList','有序列表'], ['blockquote','引用'], ['undo','撤销'], ['redo','重做']
]

function caretBox(source) {
  const host = document.createElement('div')
  const cs = getComputedStyle(source)
  for (const p of ['font-family','font-size','line-height','padding','border','box-sizing','white-space','word-wrap','tab-size','letter-spacing']) host.style.setProperty(p,cs.getPropertyValue(p))
  host.style.cssText += ';position:fixed;top:0;left:-9999px;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word'
  host.style.width = source.clientWidth+'px'
  host.textContent = source.value.slice(0,source.selectionStart)
  const mark = document.createElement('span')
  mark.textContent = ''
  host.append(mark)
  document.body.append(host)
  const rect = source.getBoundingClientRect(), m = mark.getBoundingClientRect()
  const box = {x:rect.left+m.left-host.getBoundingClientRect().left, y:rect.top+m.top-host.getBoundingClientRect().top-source.scrollTop, bottom:rect.bottom}
  host.remove()
  return box
}

function mention(host, esc, toast, getAssets) {
  const menu = document.createElement('div')
  menu.className = 'sd-at'
  menu.setAttribute('role','listbox')
  menu.hidden = true
  host.append(menu)
  let at, items = [], cache, index = 0
  const close = () => { at = null; menu.hidden = true }
  async function collect() {
    if (!cache) cache = (await getAssets()).filter(x => x.name !== '.gitkeep')
    return cache
  }
  function draw() {
    if (!at) return
    const q = at.filter.toLowerCase()
    items = cache ? cache.filter(x => !q || x.rel.toLowerCase().includes(q) || x.name.toLowerCase().includes(q)) : []
    index = Math.min(index,Math.max(items.length-1,0))
    if (!items.length) {
      menu.innerHTML = `<div class="sd-at-empty">${cache ? '无匹配资产' : '暂无资产，可先上传'}</div>`
      return
    }
    menu.innerHTML = items.slice(0,50).map((x,i) => `<button type="button" role="option" aria-selected="${i===index}" data-i="${i}">${icon('file')}<span>${esc(x.rel)}</span><small>${esc(x.name)}</small></button>`).join('')
  }
  function place(box) {
    menu.hidden = false
    const pad = 8, w = Math.min(320,innerWidth-16)
    menu.style.maxWidth = w+'px'
    let left = Math.max(pad,Math.min(box.x ?? innerWidth/2-w/2,innerWidth-w-pad))
    let top = (box.y ?? innerHeight/2) + 20
    if (top+menu.offsetHeight > innerHeight-pad) top = Math.max(pad,(box.y ?? innerHeight/2)-menu.offsetHeight-6)
    menu.style.left = left+'px'
    menu.style.top = top+'px'
  }
  async function open(probe, box) {
    let fresh = at == null
    at = probe
    try { await collect() } catch (err) { close(); toast(err.message); return }
    if (!at) return
    items = cache.slice()
    if (fresh) index = 0
    draw()
    place(box)
  }
  menu.onmousedown = e => e.preventDefault()
  menu.onclick = e => {
    const btn = e.target.closest('[data-i]')
    if (btn && at) { insert(items[Number(btn.dataset.i)]) }
  }
  function insert(item) {
    const cur = at
    close()
    const href = 'assets/'+encodeURI(item.rel)
    if (cur.mode === 'raw') {
      const el = cur.target
      el.focus()
      const link = `[${item.name}](${href})`
      el.setRangeText(link,cur.start,el.selectionEnd,'end')
      el.dispatchEvent(new Event('input',{bubbles:true}))
    } else {
      const el = cur.target
      el.focus()
      const sel = window.getSelection()
      const range = cur.range.cloneRange()
      if (sel.rangeCount && sel.isCollapsed && sel.anchorNode === cur.node)
        range.setEnd(cur.node,Math.max(sel.anchorOffset,cur.startOffset+1))
      sel.removeAllRanges()
      sel.addRange(range)
      const html = `<a href="${esc(href)}" class="sd-chip">${icon('file')}${esc(item.name)}</a>&nbsp;`
      if (!document.execCommand('insertHTML',false,html)) toast('插入失败，请改用源码模式')
    }
  }
  function keydown(e) {
    if (!at || e.isComposing) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (items.length) index = (index+(e.key === 'ArrowDown'?1:-1)+items.length)%items.length
      draw()
      return true
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      if (items.length) insert(items[index])
      else close()
      return true
    }
    if (e.key === 'Escape') { close(); return true }
    return false
  }
  function probeArea() {
    const sel = window.getSelection()
    if (!sel.rangeCount || !sel.isCollapsed) return null
    const node = sel.anchorNode
    if (node?.nodeType !== Node.TEXT_NODE) return null
    const before = node.data.slice(0,sel.anchorOffset)
    const m = before.match(/(?:^|[\s(（])@([^\s@]{0,24})$/)
    if (!m) return null
    const range = sel.getRangeAt(0).cloneRange()
    const startOffset = sel.anchorOffset-m[1].length-1
    range.setStart(node,startOffset)
    const rect = range.getBoundingClientRect()
    return {mode:'rich', target:sel.anchorNode.parentElement?.closest('[contenteditable]') || document.activeElement, startOffset, filter:m[1], range, node,
      box:{x:rect.left, y:rect.bottom}}
  }
  function probeSource(el) {
    if (el.selectionStart !== el.selectionEnd) return null
    const before = el.value.slice(0,el.selectionStart)
    const m = before.match(/(?:^|[\s(（])@([^\s@]{0,24})$/)
    if (!m) return null
    return {mode:'raw', target:el, start:el.selectionStart-m[1].length, filter:m[1], box:caretBox(el)}
  }
  return {
    input(e) {
      if (e.isComposing || e.inputType?.startsWith('delete')) return
      const rich = e.target.isContentEditable
      const probe = rich ? probeArea() : probeSource(e.target)
      if (probe) open(probe,probe.box)
      else close()
    },
    keydown(e) {
      if (keydown(e)) { e.preventDefault(); e.stopPropagation() }
    },
    close
  }
}

export function editor(host, initial, {esc,toast}, onChange, options = {}) {
  host.innerHTML = `<div class="sd-format" role="group" aria-label="文本格式">${formats.map(([key,title,label]) =>
    `<button type="button" data-format="${key}" title="${title}" aria-label="${title}">${label || icon(key)}</button>`).join('')}
    <button type="button" class="sd-mode" aria-pressed="false">${icon('source')}Markdown 源码</button></div>
    <div class="sd-hint" role="status"></div><article class="sd-md" contenteditable="true" role="textbox" aria-multiline="true" aria-label="文档正文"></article>
    <textarea class="sd-source" aria-label="Markdown 源码" spellcheck="false" hidden></textarea>`
  const [bar,hint,area,source] = host.children
  const mode = bar.lastElementChild
  let model, baseline, range
  const at = options.assets ? mention(host,esc,toast,options.assets) : null
  const read = () => {
    if (source.hidden) return model.read()
    const value = source.value
    if (value === baseline.replace(endings,'\n')) return baseline
    const breaks = baseline.match(endings) || []
    if (new Set(breaks).size > 1) {
      const before = baseline.split(endings), after = value.split('\n')
      let tail = 0
      while (tail < Math.min(before.length,after.length) && before.at(-1-tail) === after.at(-1-tail)) tail++
      return after.map((line,i) => {
        if (!i) return line
        const pos = i >= after.length-tail ? before.length-after.length+i : i
        return (breaks[pos-1] || breaks[0])+line
      }).join('')
    }
    return value.replaceAll('\n',breaks[0] || '\n')
  }
  function display(value, raw) {
    baseline = value
    area.hidden = raw
    source.hidden = !raw
    mode.setAttribute('aria-pressed',raw)
    mode.innerHTML = raw ? icon('edit')+'可视化编辑' : icon('source')+'Markdown 源码'
    for (const btn of bar.querySelectorAll('[data-format]')) btn.hidden = raw
    range = null
    if (raw) source.value = value
    else model = markdown(area,value,esc,true)
    hint.textContent = raw ? '仅编辑正文，文档元数据由系统保留。' : model.locked ? `${model.locked} 处复杂内容已保护，可切换到 Markdown 源码修改。` : ''
    hint.hidden = !hint.textContent
    ;(raw ? source : area).focus()
  }
  function remember() {
    const sel = window.getSelection()
    if (!sel.rangeCount || !area.contains(sel.anchorNode) || !area.contains(sel.focusNode)) return
    range = sel.getRangeAt(0).cloneRange()
    const block = document.queryCommandValue('formatBlock').toLowerCase()
    for (const btn of bar.querySelectorAll('[data-format]')) {
      const key = btn.dataset.format
      if (key === 'undo' || key === 'redo') continue
      btn.setAttribute('aria-pressed',isBlock(key) ? block === key : document.queryCommandState(key))
    }
  }
  area.onkeyup = area.onmouseup = area.onblur = remember
  area.oninput = source.oninput = onChange
  area.ondrop = area.ondragover = e => e.preventDefault()
  area.onbeforeinput = e => {
    if (/^(insertFromPaste|insertFromDrop|format(?!Bold|Italic))/.test(e.inputType)) e.preventDefault()
  }
  area.onpaste = e => {
    e.preventDefault()
    const text = e.clipboardData?.getData('text/plain')
    if (text && !document.execCommand('insertText',false,text)) toast('粘贴失败，请切换到源码粘贴纯文本')
  }
  bar.onmousedown = e => { if (e.target.closest('[data-format]')) e.preventDefault() }
  bar.onclick = e => {
    const btn = e.target.closest('button')
    if (!btn) return
    if (btn === mode) {
      try { display(read(),source.hidden) } catch (err) { toast(err.message) }
      return
    }
    remember()
    area.focus()
    if (range && area.contains(range.commonAncestorContainer)) {
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
    }
    const key = btn.dataset.format
    const block = isBlock(key)
    const value = block && btn.getAttribute('aria-pressed') === 'true' ? 'div' : key
    if (!document.execCommand(block ? 'formatBlock' : key,false,block ? value : null)) toast('当前选区不支持该操作')
    remember()
  }
  if (at) {
    const watch = e => { if (e.target === area || e.target === source) at.input(e) }
    area.addEventListener('input',watch)
    source.addEventListener('input',watch)
    host.addEventListener('keydown',e => {
      if (e.target === area || e.target === source) at.keydown(e)
    },true)
    area.addEventListener('blur',() => setTimeout(() => at.close(),150))
    source.addEventListener('blur',() => setTimeout(() => at.close(),150))
  }
  display(initial,false)
  return {
    read,
    dirty() {
      try { return read() !== initial } catch { return true }
    },
    replace(value) { display(value,!source.hidden); onChange() }
  }
}
