/* SpecFlow Markdown 编辑器：所见即所得 + 实时渲染 + / 命令 + @ 引用。
   设计要点：
   - DOM 即状态。每个块（行）带 data-raw / data-end（原文与行尾），读取时若规范化结果未变则输出原文，保证未修改内容逐字节往返。
   - 所有复杂内容都可编辑（无法识别的行显示为 .sd-raw 原文行）；保留“源码”切换作为兜底。
   - 撤销/重做为自管快照栈（DOM innerHTML + 选区路径），不依赖浏览器原生 undo。 */
import {confirmDialog} from './ui.mjs'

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
  image:'M3 5h18v14H3zM3 15l5-5 4 4 3-3 6 6M9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
  code:'m8 8-4 4 4 4m8-8 4 4-4 4',
  link:'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  task:'M4 5h5v5H4zM5 7.5l1 1 2-2M12 7h9M4 14h5v5H4zM5 16.5l1 1 2-2M12 16h9',
  codeblock:'M3 4h18v16H3zM9 9l-3 3 3 3m6-6 3 3-3 3',
  strike:'M4 12h16M8 7a4 4 0 0 1 8 0M8 17a4 4 0 0 0 8 0',
  hr:'M3 12h18M6 7h.01M12 7h.01M18 7h.01M6 17h.01M12 17h.01M18 17h.01',
  date:'M4 5h16v15H4zM4 10h16M8 3v4m8-4v4',
  at:'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zm0 0v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1',
  heading:'M5 4v16M19 4v16M5 12h14',
  ref:'M9 4H5v16h4M15 4h4v16h-4M9 12h6'
}
export const icon = key => `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key] || icons.file}"/></svg>`

/* ───────────── 资源引用 ───────────── */
const IMG = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i
const MIME = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', svg:'image/svg+xml', bmp:'image/bmp', ico:'image/x-icon', avif:'image/avif'}
const ASSET_FULL = /^(projects|requirements|issues)\/.+\/assets\/.+/
const dirOf = p => { p = p || ''; return p.slice(0,p.lastIndexOf('/')+1) }
const encRef = s => s.replace(/[\s()%<>"]/g,c => '%'+c.charCodeAt(0).toString(16).toUpperCase().padStart(2,'0'))
const dec = s => { try { return decodeURIComponent(s) } catch { return s } }
const isAssetHref = h => typeof h === 'string' && (h.startsWith('assets/') || ASSET_FULL.test(h))
const assetLabel = name => name.replace(/[\[\]\\`*~|<>]/g,' ').replace(/[\s\p{Cc}\u200b]+/gu,' ').trim()

/** 同所有者返回 assets/<rel>，否则返回仓库根相对完整路径；空格、括号、% 做百分号编码以保证 Markdown 链接可解析 */
export function assetRef(asset, docPath) {
  const same = asset.path === dirOf(docPath)+'assets/'+asset.rel
  return encRef(same ? 'assets/'+asset.rel : asset.path)
}
/** href 须为已解码的引用；返回仓库根相对资源路径，非资源引用返回 null */
export function resolveAsset(href, docPath) {
  if (typeof href !== 'string') return null
  if (href.startsWith('assets/')) return dirOf(docPath)+href
  return ASSET_FULL.test(href) ? href : null
}

const imgCache = new Map()
const loadingImages = new WeakSet()
function loadImage(api, path) {
  const hit = imgCache.get(path)
  if (hit && Date.now()-hit.t < 60000) return hit.p
  // 服务端 CSP 的 img-src 仅允许 self 与 data:，所以使用 data URI 而不是 blob URL
  const p = api('assetRead',{path}).then(a => {
    const mime = MIME[path.split('.').pop().toLowerCase()] || 'image/png'
    if (!a.binary) return `data:${mime};charset=utf-8,${encodeURIComponent(a.text ?? '')}`
    if (a.size > 8*1024*1024) throw Error('图片过大')
    return `data:${mime};base64,${a.base64}`
  })
  imgCache.set(path,{t:Date.now(), p})
  p.catch(() => imgCache.delete(path))
  return p
}
function hydrate(root, o = {}) {
  if (!o.api) return
  for (const box of root.querySelectorAll('.sd-img')) {
    const img = box.querySelector('img')
    if (!img || img.getAttribute('src') || loadingImages.has(img)) continue
    loadingImages.add(img)
    const current = () => root.contains(box) && img.parentElement === box
    loadImage(o.api,box.dataset.path).then(url => { if (current()) img.src = url })
      .catch(() => {
        if (!current()) return
        box.classList.add('sd-img-err')
        img.remove()
        box.append(`${box.dataset.alt || box.dataset.path.split('/').pop()}（无法预览）`)
      }).finally(() => loadingImages.delete(img))
  }
}

const imagePreviews = new WeakMap()
function bindImagePreview(root, preview) {
  if (!imagePreviews.has(root)) {
    const activate = e => {
      const box = e.target.closest?.('.sd-img')
      if (!box || !root.contains(box)) return
      const keyboard = e.type === 'keydown'
      if (keyboard && (e.target !== box || box.getAttribute('role') !== 'button' ||
        e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !['Enter',' '].includes(e.key))) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat && typeof imagePreviews.get(root) === 'function') {
        const path = box.dataset.path
        imagePreviews.get(root)(path,box.dataset.alt.trim() || path.split('/').pop(),box)
      }
    }
    root.addEventListener('dblclick',activate)
    root.addEventListener('keydown',activate)
  }
  imagePreviews.set(root,preview)
}

/* ───────────── 行内渲染（Markdown → HTML） ───────────── */
const INLINE = /(`+)(?!`)([\s\S]*?[^`])\1(?!`)|(!?)\[([^\]\n]*)\]\(([^\s)]+)\)|\*\*(?=\S)((?:(?!\*\*)[\s\S])+?)(?<=\S)\*\*|~~(?=\S)((?:(?!~~)[\s\S])+?)(?<=\S)~~|(?<![*\w\\])\*(?=[^\s*])((?:(?!\*)[\s\S])+?)(?<=[^\s*])\*(?!\*)/g

function linkHtml(bang, label, url, esc, o) {
  const href = esc(url), ce = o.editing ? ' contenteditable="false"' : '', full = dec(url)
  const data = `data-l="${esc(label)}"${bang ? ' data-img="1"' : ''}`
  if (isAssetHref(url) || isAssetHref(full)) {
    const path = resolveAsset(full,o.docPath)
    const name = label || full.split('/').pop()
    if (bang && o.api && path && IMG.test(path)) {
      const action = typeof o.onPreviewImage === 'function'
        ? ` role="button" tabindex="0" aria-haspopup="dialog" aria-label="预览图片：${esc(label.trim() || path.split('/').pop())}"` : ''
      return `<span class="sd-img" data-ref="${href}" data-path="${esc(path)}" data-alt="${esc(label)}"${ce}${action}><img alt="${esc(label)}"></span>`
    }
    return `<a href="${href}" class="sd-chip" ${data} title="静态资产"${ce}>${icon(bang ? 'image' : 'file')}${esc(name)}</a>`
  }
  if (/^(https?:\/\/|mailto:)/i.test(url)) {
    if (bang) return `<a href="${href}" ${data} target="_blank" rel="noopener noreferrer" class="sd-xi"${ce}>${icon('image')}${esc(label || url)}</a>`
    return `<a href="${href}" target="_blank" rel="noopener noreferrer">${inline(label,esc,o) || esc(url)}</a>`
  }
  return `<span class="sd-xlink" data-href="${href}"${bang ? ' data-img="1"' : ''}>${bang ? esc(label) : inline(label,esc,o)}</span>`
}

function inline(text, esc, o = {}) {
  let out = '', last = 0
  for (const m of text.matchAll(INLINE)) {
    out += esc(text.slice(last,m.index))
    last = m.index+m[0].length
    if (m[2] != null) out += `<code>${esc(m[2].replace(/^ (.*) $/,'$1'))}</code>`
    else if (m[5] != null) out += linkHtml(m[3] === '!',m[4],m[5],esc,o)
    else if (m[6] != null) out += `<strong>${inline(m[6],esc,o)}</strong>`
    else if (m[7] != null) out += `<del>${inline(m[7],esc,o)}</del>`
    else out += `<em>${inline(m[8],esc,o)}</em>`
  }
  out += esc(text.slice(last))
  return o.editing ? out : out.replace(/&lt;br\s*\/?&gt;/gi,'<br>')
}

/* ───────────── 块解析（Markdown → DOM） ───────────── */
const endings = /\r\n|\n|\r/g
const splitRow = line => {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0,-1)
  return s.split(/(?<!\\)\|/).map(x => x.trim().replace(/\\\|/g,'|'))
}
const isDelim = line => line != null && line.includes('-') && line.includes('|') && splitRow(line).every(x => /^:?-+:?$/.test(x))
const alignOf = x => x.startsWith(':') ? (x.endsWith(':') ? 'c' : 'l') : x.endsWith(':') ? 'r' : 'n'
const indentW = s => s.replace(/\t/g,'    ').length
const LIST = /^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]+|$)(.*)$/

function parse(text, esc, editing, o) {
  const lines = text.split(endings), breaks = text.match(endings) || []
  const nl = breaks[0] || '\n', nodes = []
  const make = (tag, html, cls) => {
    const e = document.createElement(tag)
    if (html != null) e.innerHTML = html
    if (cls) e.className = cls
    return e
  }
  const inl = s => inline(s,esc,o)
  const rawOf = (a, b) => { let s = lines[a]; for (let k = a; k < b; k++) s += breaks[k]+lines[k+1]; return s }
  const mark = (e, a, b = a) => { if (editing) { e.dataset.raw = rawOf(a,b); e.dataset.end = breaks[b] ?? '' } return e }
  let quote = null, list = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let m
    if ((m = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)) && !(m[1][0] === '`' && m[2].includes('`'))) {
      quote = list = null
      const close = new RegExp(`^ {0,3}${m[1][0]}{${m[1].length},}\\s*$`)
      let j = i
      while (j+1 < lines.length && !close.test(lines[j+1])) j++
      const body = lines.slice(i+1,j+1).join('\n')
      const end = j+1 < lines.length ? j+1 : j
      const pre = make('pre')
      pre.dataset.lang = m[2].trim()
      pre.append(make('code',esc(body) || '\u200b'))
      nodes.push(mark(pre,i,end))
      i = end
    } else if (line.includes('|') && isDelim(lines[i+1]) && splitRow(line).length === splitRow(lines[i+1]).length) {
      quote = list = null
      const head = splitRow(line), delim = splitRow(lines[i+1]), width = head.length
      const table = make('table')
      table.dataset.align = Array.from({length:width},(_, k) => alignOf(delim[k] || '---')).join(',')
      const row = (cells, tag) => {
        const tr = make('tr')
        for (let k = 0; k < Math.max(width,cells.length); k++) tr.append(make(tag,inl(cells[k] ?? '') || '<br>'))
        return tr
      }
      table.append(make('thead'),make('tbody'))
      table.firstChild.append(row(head,'th'))
      let j = i+1
      while (lines[j+1]?.includes('|') && lines[j+1].trim()) table.lastChild.append(row(splitRow(lines[++j]),'td'))
      const al = table.dataset.align.split(',')
      for (const tr of table.rows) [...tr.cells].forEach((c,k) => { if (al[k] && al[k] !== 'n') c.style.textAlign = {l:'left',c:'center',r:'right'}[al[k]] })
      nodes.push(mark(table,i,j))
      i = j
    } else if (!line.trim()) {
      quote = list = null
      nodes.push(mark(make('div','<br>'),i))
    } else if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
      quote = list = null
      nodes.push(mark(make('hr'),i))
    } else if ((m = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/))) {
      quote = list = null
      nodes.push(mark(make('h'+m[1].length,inl(m[2] || '') || '<br>'),i))
    } else if ((m = line.match(/^ {0,3}>[ ]?(.*)$/))) {
      list = null
      if (!quote) nodes.push(quote = make('blockquote'))
      quote.append(mark(make('div',inl(m[1]) || '<br>'),i))
    } else if ((m = line.match(LIST)) && (list || indentW(m[1]) < 4)) {
      quote = null
      const [, ind, mk, , rest] = m
      const ordered = /\d/.test(mk), w = indentW(ind)
      if (!list) list = []
      while (list.length && w <= list.at(-1).indent-2) list.pop()
      const newList = parentLi => {
        const el = make(ordered ? 'ol' : 'ul')
        if (ordered && parseInt(mk,10) !== 1) el.setAttribute('start',parseInt(mk,10))
        if (parentLi) parentLi.append(el); else nodes.push(el)
        list.push({indent:w, ordered, el, last:null})
      }
      let top = list.at(-1)
      if (!top) newList(null)
      else if (w >= top.indent+2) newList(top.last)
      else if (top.ordered !== ordered) { list.pop(); newList(list.at(-1)?.last || null) }
      top = list.at(-1)
      const li = make('li'), task = rest.match(/^\[([ xX])\](?:[ \t]+|$)(.*)$/)
      if (task) {
        const box = make('input')
        box.type = 'checkbox'
        box.className = 'sd-box'
        if (task[1] !== ' ') box.setAttribute('checked','')
        if (!editing) box.disabled = true
        li.append(box)
      }
      li.insertAdjacentHTML('beforeend',inl(task ? task[2] : rest) || '<br>')
      if (editing) { li.dataset.d = list.length-1; li.dataset.t = ordered ? 'o' : 'u' }
      top.el.append(mark(li,i))
      top.last = li
    } else {
      quote = list = null
      if (/^(?: {4,}|\t)\S|^\s*<\/?[A-Za-z!]|^ {0,3}\[[^\]]+\]:\s/.test(line)) nodes.push(mark(make('div',esc(line),'sd-raw'),i))
      else nodes.push(mark(make('div',inl(line)),i))
    }
  }
  return {nodes, nl}
}

/* ───────────── 序列化（DOM → Markdown） ───────────── */
const ZW = /\u200b/g
const longestTicks = s => Math.max(0,...(s.match(/`+/g) || []).map(x => x.length))
const isSubList = n => n.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL')
const ownNodes = li => [...li.childNodes].filter(n => !isSubList(n) && !(n.nodeType === 1 && n.classList.contains('sd-box')))

function wrapMd(mark, inner) {
  const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/)
  return m[2] ? m[1]+mark+m[2]+mark+m[3] : inner
}
function inlNodes(nodes) {
  let s = ''
  for (const n of nodes) {
    if (n.nodeType === 3) { s += n.data.replace(ZW,'').replaceAll('\u00a0',' '); continue }
    if (n.nodeType !== 1) continue
    const tag = n.tagName, cls = n.classList
    if (tag === 'BR') { if (n.nextSibling) s += '\n' }
    else if (tag === 'STRONG' || tag === 'B') s += wrapMd('**',inlNodes(n.childNodes))
    else if (tag === 'EM' || tag === 'I') s += wrapMd('*',inlNodes(n.childNodes))
    else if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') s += wrapMd('~~',inlNodes(n.childNodes))
    else if (tag === 'CODE') {
      const t = n.textContent.replace(ZW,'')
      if (t) { const k = '`'.repeat(longestTicks(t)+1); s += k+(t.startsWith('`') || t.endsWith('`') ? ` ${t} ` : t)+k }
    } else if (cls.contains('sd-img')) s += `![${n.dataset.alt ?? ''}](${n.dataset.ref})`
    else if (cls.contains('sd-xlink')) s += `${n.dataset.img ? '!' : ''}[${n.dataset.img ? n.textContent : inlNodes(n.childNodes)}](${n.dataset.href})`
    else if (tag === 'A') {
      const href = n.getAttribute('href') || ''
      if (n.dataset.l != null) s += `${n.dataset.img ? '!' : ''}[${n.dataset.l}](${href})`
      else if (href) s += `[${inlNodes(n.childNodes)}](${href})`
      else s += inlNodes(n.childNodes)
    } else if (tag === 'SVG' || tag === 'svg' || tag === 'INPUT' || isSubList(n)) continue
    else s += inlNodes(n.childNodes)
  }
  return s
}
const inl = el => inlNodes(el.childNodes)
const cellMd = c => inl(c).replace(/\|/g,'\\|').replace(/\n/g,'<br>').trim()

function liMarker(li) {
  const p = li.parentElement
  return p.tagName === 'OL' ? `${(p.start || 1)+[...p.children].indexOf(li)}. ` : '- '
}
function liDepth(li) { let d = 0; for (let a = li.parentElement?.closest('li'); a; a = a.parentElement?.closest('li')) d++; return d }
function liIndent(li) {
  let w = 0
  for (let a = li.parentElement?.closest('li'); a; a = a.parentElement?.closest('li')) w += liMarker(a).length
  return ' '.repeat(w)
}
const taskOf = li => { const b = li.firstElementChild; return b?.classList.contains('sd-box') ? (b.checked ? '[x] ' : '[ ] ') : '' }
const canonLi = li => liIndent(li)+liMarker(li)+taskOf(li)+inlNodes(ownNodes(li))

function canonTable(t) {
  const rows = [...t.rows], width = rows[0]?.cells.length || 1
  const al = (t.dataset.align || '').split(',')
  const line = cells => '| '+Array.from({length:Math.max(width,cells.length)},(_, k) => cells[k] ? cellMd(cells[k]) : '').join(' | ')+' |'
  const delim = Array.from({length:width},(_, k) => ({l:':---',c:':---:',r:'---:'}[al[k]] || '---')).join(' | ')
  return [line([...rows[0].cells]),`| ${delim} |`,...rows.slice(1).map(r => line([...r.cells]))].join('\n')
}
function canonPre(pre) {
  const code = pre.textContent.replace(ZW,'')
  const fence = '`'.repeat(Math.max(3,longestTicks(code)+1))
  return `${fence}${pre.dataset.lang || ''}\n${code ? code+'\n' : ''}${fence}`
}
function canon(el) {
  const tag = el.tagName
  if (tag === 'HR') return '---'
  if (tag === 'PRE') return canonPre(el)
  if (tag === 'TABLE') return canonTable(el)
  if (tag === 'LI') return canonLi(el)
  if (/^H[1-6]$/.test(tag)) return '#'.repeat(Number(tag[1]))+' '+inl(el)
  if (el.classList.contains('sd-raw')) return el.textContent.replace(ZW,'')
  const t = inl(el)
  return el.parentElement?.tagName === 'BLOCKQUOTE' ? '> '+t : t
}
/** 为所有带 data-raw 的块记录规范化签名（仅当与原文不同时才写入） */
function finalize(root) {
  for (const el of [root, ...root.querySelectorAll('[data-raw]')]) {
    if (el.nodeType !== 1 || el.dataset?.raw == null) continue
    const c = canon(el)
    if (c !== el.dataset.raw) el.dataset.sig = c; else delete el.dataset.sig
  }
}

function serialize(area, nl) {
  const segs = []
  const put = (el, text) => {
    const same = el.dataset.raw != null && text === (el.dataset.sig ?? el.dataset.raw)
    segs.push({t: same ? el.dataset.raw : text.replaceAll('\n',nl), e: el.dataset.end})
  }
  function listSegs(list) {
    for (const li of list.children) {
      if (li.tagName === 'LI') {
        const cur = canonLi(li), raw = li.dataset.raw
        if (raw != null && cur === (li.dataset.sig ?? raw)) segs.push({t:raw, e:li.dataset.end})
        else {
          let pre = liIndent(li)+liMarker(li)
          const m = raw?.match(/^([ \t]*)([-+*]|\d{1,9}([.)]))([ \t]+)/)
          const ordered = li.parentElement.tagName === 'OL'
          if (m && li.dataset.t === (ordered ? 'o' : 'u')) {
            const ind = Number(li.dataset.d) === liDepth(li) ? m[1] : liIndent(li)
            pre = ind+(ordered ? (li.parentElement.start || 1)+[...li.parentElement.children].indexOf(li)+m[3] : m[2])+m[4]
          }
          segs.push({t:(pre+taskOf(li)+inlNodes(ownNodes(li))).replaceAll('\n',nl), e:li.dataset.end})
        }
      }
      for (const sub of li.children) if (isSubList(sub)) listSegs(sub)
    }
  }
  let stray = []
  const flush = () => {
    if (!stray.length) return
    const t = inlNodes(stray).trim() ? inlNodes(stray) : ''
    segs.push({t,e:undefined})
    stray = []
  }
  for (const n of area.childNodes) {
    if (n.nodeType !== 1 || !/^(DIV|P|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR)$/.test(n.tagName)) { stray.push(n); continue }
    flush()
    if (isSubList(n)) listSegs(n)
    else if (n.tagName === 'BLOCKQUOTE') for (const ln of n.children) put(ln,'> '+inl(ln))
    else if (n.dataset.guard != null && !inl(n).trim()) segs.push({t:'',e:undefined,guard:true})
    else put(n,canon(n))
  }
  flush()
  if (segs.at(-1)?.guard) segs.pop()
  return segs.map((s,i) => s.t+(i < segs.length-1 ? (s.e || nl) : '')).join('')
}

/** 只读渲染；editing=true 时返回 {read}（兼容旧用法）。opts: {docPath, api, onPreviewImage} 用于图片预览与资源识别 */
export function markdown(area, text, esc, editing = false, opts = {}) {
  const o = {...opts, editing}
  const {nodes, nl} = parse(text,esc,editing,o)
  area.replaceChildren(...nodes)
  bindImagePreview(area,o.onPreviewImage)
  hydrate(area,o)
  if (!editing) return
  finalize(area)
  return {locked:0, read:() => serialize(area,nl)}
}

/* ───────────── 弹出菜单（/ 命令与 @ 引用共用） ───────────── */
function popup(host, esc) {
  const el = document.createElement('div')
  el.className = 'sd-pop'
  el.setAttribute('role','listbox')
  el.hidden = true
  host.append(el)
  let items = [], index = 0, pick = null, kind = ''
  el.onmousedown = e => e.preventDefault()
  el.onclick = e => {
    const b = e.target.closest('[data-i]')
    if (b && pick) pick(items[Number(b.dataset.i)])
  }
  el.onmouseover = e => {
    const b = e.target.closest('[data-i]')
    if (b && Number(b.dataset.i) !== index) select(Number(b.dataset.i),false)
  }
  function select(i, scroll = true) {
    index = i
    el.querySelectorAll('[data-i]').forEach(b => b.setAttribute('aria-selected',Number(b.dataset.i) === i))
    if (scroll) el.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  }
  function draw(empty) {
    index = Math.min(index,Math.max(items.length-1,0))
    if (!items.length) { el.innerHTML = `<div class="sd-pop-empty">${esc(empty || '无匹配项')}</div>`; return }
    let html = '', last
    items.forEach((it,i) => {
      if (it.group && it.group !== last) { html += `<div class="sd-pop-g">${esc(it.group)}</div>`; last = it.group }
      html += `<button type="button" role="option" aria-selected="${i === index}" data-i="${i}"><span class="sd-pop-i">${it.thumb ? '<img alt="">' : icon(it.icon)}</span><span class="sd-pop-t">${esc(it.label)}</span><small>${esc(it.hint || '')}</small></button>`
    })
    el.innerHTML = html
    items.forEach((it,i) => { if (it.thumb) it.thumb(el.querySelector(`[data-i="${i}"] img`)) })
  }
  function place(box) {
    el.hidden = false
    const pad = 8, w = Math.min(340,innerWidth-16)
    el.style.width = w+'px'
    const x = box?.x ?? innerWidth/2-w/2, y = box?.y ?? innerHeight/3
    const h = el.offsetHeight
    el.style.left = Math.max(pad,Math.min(x,innerWidth-w-pad))+'px'
    el.style.top = (y+h+26 > innerHeight-pad ? Math.max(pad,(box?.top ?? y)-h-6) : y+20)+'px'
  }
  return {
    get open() { return !el.hidden },
    get kind() { return kind },
    show(k, list, box, onPick, empty) {
      if (kind !== k || el.hidden) index = 0
      kind = k; items = list; pick = onPick
      draw(empty)
      place(box)
    },
    hide() { el.hidden = true; kind = ''; pick = null },
    key(e) {
      if (el.hidden || e.isComposing) return false
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (items.length) select((index+(e.key === 'ArrowDown' ? 1 : -1)+items.length)%items.length)
        return true
      }
      if (e.key === 'Enter' || e.key === 'Tab') { if (items.length) pick(items[index]); else this.hide(); return true }
      if (e.key === 'Escape') { this.hide(); return 'esc' }
      return false
    }
  }
}

function caretBox(source) {
  const host = document.createElement('div')
  const cs = getComputedStyle(source)
  for (const p of ['font-family','font-size','line-height','padding','border','box-sizing','white-space','word-wrap','tab-size','letter-spacing']) host.style.setProperty(p,cs.getPropertyValue(p))
  host.style.cssText += ';position:fixed;top:0;left:-9999px;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word'
  host.style.width = source.clientWidth+'px'
  host.textContent = source.value.slice(0,source.selectionStart)
  const mark = document.createElement('span')
  mark.textContent = '​'
  host.append(mark)
  document.body.append(host)
  const rect = source.getBoundingClientRect(), m = mark.getBoundingClientRect()
  const box = {x:rect.left+m.left-host.getBoundingClientRect().left, y:rect.top+m.top-host.getBoundingClientRect().top-source.scrollTop, top:rect.top+m.top-host.getBoundingClientRect().top-source.scrollTop}
  host.remove()
  return box
}

const pad2 = n => String(n).padStart(2,'0')
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}` }
const fmtSize = n => n < 1024 ? n+' B' : n < 1048576 ? (n/1024).toFixed(1)+' KB' : (n/1048576).toFixed(1)+' MB'
const ownerLabel = {project:'项目', ar:'AR', issue:'问题单'}
const ownerOrder = {project:0, ar:1, issue:2}
const fuzzy = (hay, q) => {
  hay = hay.toLowerCase()
  if (q.split(/\s+/).every(t => hay.includes(t))) return true
  let i = 0
  for (const c of hay) if (c === q[i] && ++i === q.length) return true
  return false
}

/* ───────────── 编辑器 ───────────── */
const formats = [
  ['p','正文','正文'], ['h1','一级标题','H1'], ['h2','二级标题','H2'], ['h3','三级标题','H3'], '|',
  ['bold','粗体 (Ctrl+B)'], ['italic','斜体 (Ctrl+I)'], ['strike','删除线'], ['icode','行内代码','code'], ['link','链接 (Ctrl+K)'], '|',
  ['ul','无序列表','insertUnorderedList'], ['ol','有序列表','insertOrderedList'], ['task','任务列表'], ['quote','引用','blockquote'],
  ['pre','代码块','codeblock'], ['table','表格','template'], ['hr','分割线'], ['asset','引用静态资源 (@)','at'], '|',
  ['undo','撤销 (Ctrl+Z)'], ['redo','重做 (Ctrl+Y)']
]
const tableTools = [['row+','下方加行','+行'], ['col+','右侧加列','+列'], ['row-','删除当前行','-行'], ['col-','删除当前列','-列']]
const LEAF = 'div,h1,h2,h3,h4,h5,h6,li,td,th,pre'
const ATOM = '.sd-chip,.sd-img,img,.sd-xi'

const TEXT_MIME = /^(?:text\/.+|application\/(?:[\w.+-]+\+(?:json|xml)|(?:x-)?(?:markdown|json|ndjson|xml|yaml|toml|javascript|ecmascript|typescript|csv|sql|sh|shellscript|httpd-php)))$/i
const TEXT_EXT = /\.(?:md|markdown|mdown|mkd|txt|text|log|csv|tsv|json|jsonl|ndjson|ya?ml|toml|xml|html?|css|scss|[cm]?[jt]s|[jt]sx|py|rb|go|rs|java|c|h|cpp|hpp|sh|bash|zsh|ps1|bat|cmd|ini|conf|cfg|env|properties|sql|rst|adoc)$/i
const MAX_DROP_BYTES = 2*1024*1024, MAX_DROP_LINES = 20000
const fileType = file => file.type.split(';',1)[0].trim().toLowerCase()
const isImageFile = (file, type = fileType(file)) => type.startsWith('image/') ||
  ((!type || type === 'application/octet-stream') && IMG.test(file.name))
const isTextFile = (file, type) => TEXT_MIME.test(type) ||
  (type === 'application/vnd.ms-excel' && /\.csv$/i.test(file.name)) ||
  ((!type || type === 'application/octet-stream' || type === 'application/x-empty') && TEXT_EXT.test(file.name))
const hasDragFiles = dt => !!(dt?.files?.length || Array.from(dt?.types || []).includes('Files') ||
  Array.from(dt?.items || []).some(item => item.kind === 'file'))

function clipboardImage(dt) {
  let image = false
  const usable = file => {
    if (!(file instanceof File) || !isImageFile(file)) return false
    image = true
    return file.size > 0
  }
  for (const file of Array.from(dt?.files || [])) if (usable(file)) return {file}
  for (const item of Array.from(dt?.items || [])) {
    if (item.kind !== 'file') continue
    const type = (item.type || '').toLowerCase()
    if (type.startsWith('image/')) image = true
    else if (type && type !== 'application/octet-stream') continue
    let file
    // Clipboard file handles must be read during the event, and can be unavailable.
    try { file = item.getAsFile?.() } catch { continue }
    if (usable(file)) return {file}
  }
  return {image}
}

async function readDropText(file) {
  // 限制待渲染的正文体积，避免一次导入大量 DOM 块。
  if (file.size > MAX_DROP_BYTES) throw Error('文件超过 2 MiB，请拆分后再导入。')
  let bytes
  try { bytes = new Uint8Array(await file.arrayBuffer()) }
  catch { throw Error('无法读取文件，请确认文件可访问后重试。') }
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' :
    bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  const binary = () => Error('文件包含二进制内容，请改用纯文本文件。')
  // UTF-8 中的 NUL 等控制字节不会出现在多字节字符内部。
  if (encoding === 'utf-8' && bytes.some(b => (b < 32 && b !== 9 && b !== 10 && b !== 12 && b !== 13) || b === 127)) throw binary()
  let text
  try { text = new TextDecoder(encoding,{fatal:true}).decode(bytes) }
  catch { throw Error('无法识别文本编码，请另存为 UTF-8 后重试。') }
  if (/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text)) throw binary()
  let lines = 1
  for (const _ of text.matchAll(endings)) {
    if (++lines > MAX_DROP_LINES) throw Error('文件超过 20,000 行，请拆分后再导入。')
  }
  return text
}

export function editor(host, initial, ctx, onChange, options = {}) {
  const {esc, toast} = ctx
  const o = {editing:true, docPath:options.docPath, api:ctx.api, onPreviewImage:options.onPreviewImage}
  host.classList.add('sd-ed')
  host.innerHTML = `<div class="sd-format" role="group" aria-label="文本格式">${formats.map(f => {
      if (f === '|') return '<i class="sd-sep" aria-hidden="true"></i>'
      if (f[0] === 'asset' && !options.assets) return ''
      return `<button type="button" data-format="${f[0]}" title="${f[1]}" aria-label="${f[1]}" aria-pressed="false">${f[2] && !icons[f[2]] ? f[2] : icon(f[2] || f[0])}</button>`
    }).join('')}<span class="sd-tbl" hidden>${tableTools.map(([k,t,l]) => `<button type="button" data-format="${k}" title="${t}">${l}</button>`).join('')}</span>
    <button type="button" class="sd-mode" aria-pressed="false">${icon('source')}Markdown 源码</button></div>
    <div class="sd-hint" role="status"></div><article class="sd-md" contenteditable="true" role="textbox" aria-multiline="true" aria-label="文档正文" spellcheck="false"></article>
    <textarea class="sd-source" aria-label="Markdown 源码" spellcheck="false" hidden></textarea>`
  const [bar,hint,area,source] = host.children
  const mode = bar.lastElementChild
  const pop = popup(host,esc)
  let baseline, nl = '\n', revision = 0
  const changed = () => { revision++; onChange?.() }
  let assetCache, slash = null, dismissed = null, atState = null

  /* —— DOM 与选区工具 —— */
  const rng = () => {
    const s = getSelection()
    if (!s.rangeCount) return null
    const r = s.getRangeAt(0)
    return area.contains(r.startContainer) && area.contains(r.endContainer) ? r : null
  }
  const setCaret = (node, off) => {
    const r = document.createRange()
    r.setStart(node,off)
    r.collapse(true)
    const s = getSelection()
    s.removeAllRanges()
    s.addRange(r)
  }
  const leafOf = node => {
    let n = node?.nodeType === 1 ? node : node?.parentElement
    const e = n?.closest(LEAF)
    return e && e !== area && area.contains(e) ? e : null
  }
  const own = leaf => leaf.tagName === 'LI' ? ownNodes(leaf) : [...leaf.childNodes]
  const contentRange = leaf => {
    const r = document.createRange()
    r.selectNodeContents(leaf)
    if (leaf.tagName === 'LI') {
      const box = leaf.firstElementChild
      if (box?.classList.contains('sd-box')) r.setStartAfter(box)
      const sub = [...leaf.children].find(isSubList)
      if (sub) r.setEndBefore(sub)
    }
    return r
  }
  const isEmptyLeaf = leaf => own(leaf).every(n => n.nodeType === 3 ? !n.data.replace(ZW,'') : n.nodeName === 'BR' || (n.nodeType === 1 && !n.textContent.replace(ZW,'') && !n.matches(ATOM) && !n.querySelector(ATOM)))
  const fixEmpty = leaf => {
    if (leaf.tagName === 'PRE' || !isEmptyLeaf(leaf)) return
    for (const n of own(leaf)) n.remove()
    const br = document.createElement('br')
    const sub = leaf.tagName === 'LI' ? [...leaf.children].find(isSubList) : null
    leaf.insertBefore(br,sub || null)
  }
  const caretStart = leaf => {
    const cr = contentRange(leaf)
    const n = cr.startContainer.childNodes[cr.startOffset]
    if (n?.nodeType === 3) setCaret(n,0)
    else setCaret(cr.startContainer,cr.startOffset)
  }
  const caretEnd = leaf => {
    const cr = contentRange(leaf)
    let off = cr.endOffset
    const prev = cr.endContainer.childNodes[off-1]
    if (prev?.nodeType === 3) return setCaret(prev,prev.data.length)
    if (prev?.nodeName === 'BR') off--
    setCaret(cr.endContainer,off)
  }
  const textBefore = (leaf, r = rng()) => {
    const cr = contentRange(leaf)
    cr.setEnd(r.startContainer,r.startOffset)
    return cr
  }
  const lenBefore = leaf => textBefore(leaf).toString().length
  function posAt(leaf, n) {
    const walker = document.createTreeWalker(contentRange(leaf).commonAncestorContainer,NodeFilter.SHOW_TEXT)
    const cr = contentRange(leaf)
    let node
    while ((node = walker.nextNode())) {
      if (!cr.intersectsNode(node) || (leaf.tagName === 'LI' && node.parentElement.closest('li') !== leaf)) continue
      if (n <= node.data.length) return setCaret(node,n)
      n -= node.data.length
    }
    caretEnd(leaf)
  }
  const atStart = leaf => {
    const r = rng()
    if (!r) return false
    const f = textBefore(leaf,r).cloneContents()
    return !f.textContent.replace(ZW,'') && !f.querySelector(ATOM+',a,code,span')
  }
  const atEnd = leaf => {
    const r = rng()
    if (!r) return false
    const cr = contentRange(leaf)
    cr.setStart(r.endContainer,r.endOffset)
    const f = cr.cloneContents()
    return !f.textContent.replace(ZW,'') && !f.querySelector(ATOM)
  }
  const newEl = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e }
  const newDiv = () => { const d = newEl('div'); d.append(newEl('br')); return d }
  const keepEnd = (from, to) => { if (from.dataset?.end != null) to.dataset.end = from.dataset.end }
  const box = () => { const b = newEl('input','sd-box'); b.type = 'checkbox'; return b }
  function pruneEmpty(leaf) {
    for (const e of [...leaf.querySelectorAll('strong,b,em,i,code,del,strike,s,a:not([data-l]),span:not(.sd-img):not(.sd-xlink)')])
      if (!e.textContent.replace(ZW,'') && !e.querySelector(ATOM)) e.remove()
  }

  /* —— 规范化 —— */
  function withSel(fn) {
    const s = getSelection()
    const keep = s.rangeCount && area.contains(s.anchorNode) ? [s.anchorNode,s.anchorOffset,s.focusNode,s.focusOffset] : null
    fn()
    if (keep && area.contains(keep[0]) && area.contains(keep[2])) s.setBaseAndExtent(...keep)
  }
  function normalize() {
    withSel(() => {
      for (const e of area.querySelectorAll('span[style]:not(.sd-img),font')) e.replaceWith(...e.childNodes)
      for (const e of area.querySelectorAll('[style]')) if (!/^(TD|TH)$/.test(e.tagName)) e.removeAttribute('style')
      const ok = /^(DIV|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR)$/
      let wrap = null
      for (const n of [...area.childNodes]) {
        if (n.nodeType === 1 && ok.test(n.tagName)) { wrap = null; continue }
        if (n.nodeType === 1 && n.tagName === 'P') { const d = newEl('div'); d.append(...n.childNodes); n.replaceWith(d); wrap = null; continue }
        if (n.nodeType === 3 && !n.data && !wrap) { n.remove(); continue }
        if (!wrap) { wrap = newEl('div'); n.before(wrap) }
        wrap.append(n)
      }
      for (const q of area.querySelectorAll('blockquote')) {
        let w = null
        for (const n of [...q.childNodes]) {
          if (n.nodeType === 1 && n.tagName === 'DIV') { w = null; continue }
          if (!w) { w = newEl('div'); n.before(w) }
          w.append(n)
        }
        if (!q.firstChild) q.remove()
      }
      for (const l of area.querySelectorAll('ul,ol')) if (!l.firstElementChild) l.remove()
      if (!area.firstChild) area.append(newDiv())
      for (const g of area.querySelectorAll(':scope > [data-guard]')) {
        if (inl(g).trim()) g.removeAttribute('data-guard')
        else if (g !== area.lastElementChild || !g.previousElementSibling?.matches('pre,table,hr')) g.remove()
      }
      const last = area.lastElementChild
      if (last.matches('pre,table,hr')) { const g = newDiv(); g.dataset.guard = ''; area.append(g) }
    })
  }

  /* —— 历史（自管撤销栈） —— */
  const path = node => { const p = []; for (; node && node !== area; node = node.parentNode) p.unshift([...node.parentNode.childNodes].indexOf(node)); return p }
  const walk = p => { let n = area; for (const i of p) { n = n?.childNodes[i]; if (!n) return null } return n }
  const saveSel = () => {
    const s = getSelection()
    if (!s.rangeCount || !area.contains(s.anchorNode) || !area.contains(s.focusNode)) return null
    return [path(s.anchorNode),s.anchorOffset,path(s.focusNode),s.focusOffset]
  }
  const loadSel = sel => {
    if (!sel) return
    const a = walk(sel[0]), f = walk(sel[2])
    if (!a || !f) return
    try { getSelection().setBaseAndExtent(a,Math.min(sel[1],a.nodeType === 3 ? a.data.length : a.childNodes.length),f,Math.min(sel[3],f.nodeType === 3 ? f.data.length : f.childNodes.length)) } catch {}
  }
  const html = () => {
    if (!area.querySelector('.sd-img img[src]')) return area.innerHTML
    const c = area.cloneNode(true)
    for (const i of c.querySelectorAll('.sd-img img')) i.removeAttribute('src')
    return c.innerHTML
  }
  let hist = [], hi = -1, lastT = 0, lastCo = false
  function record(co = false) {
    const s = {html:html(), sel:saveSel()}, now = Date.now()
    if (co && lastCo && now-lastT < 700 && hi > 0) hist[hi] = s
    else {
      hist.length = hi+1
      hist.push(s)
      hi++
      if (hist.length > 100) { hist.shift(); hi-- }
    }
    lastT = now
    lastCo = co
  }
  function restore(i) {
    if (i < 0 || i >= hist.length) return
    hi = i
    lastCo = false
    area.innerHTML = hist[i].html
    hydrate(area,o)
    area.focus()
    loadSel(hist[i].sel)
    pop.hide()
    syncBar()
    changed()
  }
  const undo = () => restore(hi-1), redo = () => restore(hi+1)
  function commit(co = false) {
    normalize()
    record(co)
    syncBar()
    changed()
  }

  /* —— 块级转换 —— */
  const kindOf = leaf => {
    const t = leaf.tagName
    if (t === 'LI') return taskOf(leaf) ? 'task' : leaf.parentElement.tagName === 'OL' ? 'ol' : 'ul'
    if (t === 'PRE') return 'pre'
    if (/^H[1-6]$/.test(t)) return t.toLowerCase()
    if (t === 'DIV') return leaf.parentElement.tagName === 'BLOCKQUOTE' ? 'quote' : 'p'
    return null
  }
  function liToDiv(li) {
    const list = li.parentElement, idx = [...list.children].indexOf(li)
    const after = [...list.children].slice(idx+1)
    const div = newEl('div')
    div.append(...ownNodes(li))
    fixEmpty(div)
    const subs = [...li.children].filter(isSubList)
    const tail = []
    if (after.length) {
      const rest = newEl(list.tagName.toLowerCase())
      if (list.tagName === 'OL') rest.setAttribute('start',(list.start || 1)+idx+1)
      rest.append(...after)
      tail.push(rest)
    }
    list.after(div,...subs,...tail)
    li.remove()
    if (!list.firstElementChild) list.remove()
    keepEnd(li,div)
    return div
  }
  function quoteToDiv(d) {
    const q = d.parentElement, idx = [...q.children].indexOf(d), after = [...q.children].slice(idx+1)
    const div = newEl('div')
    div.append(...d.childNodes)
    let tail = null
    if (after.length) { tail = newEl('blockquote'); tail.append(...after) }
    q.after(div)
    if (tail) div.after(tail)
    d.remove()
    if (!q.firstElementChild) q.remove()
    keepEnd(d,div)
    return div
  }
  function outdent(li) {
    const list = li.parentElement, parent = list.parentElement.closest('li')
    if (!parent) return li
    const idx = [...list.children].indexOf(li), after = [...list.children].slice(idx+1)
    if (after.length) {
      let sub = [...li.children].find(isSubList)
      if (!sub) { sub = newEl(list.tagName.toLowerCase()); li.append(sub) }
      sub.append(...after)
    }
    parent.after(li)
    if (!list.firstElementChild) list.remove()
    return li
  }
  function indent(li) {
    const prev = li.previousElementSibling
    if (!prev) return false
    let sub = [...prev.children].reverse().find(isSubList)
    if (!sub) { sub = newEl(li.parentElement.tagName.toLowerCase()); prev.append(sub) }
    sub.append(li)
    return true
  }
  function toPre(src, lines) {
    const pre = newEl('pre'), code = newEl('code')
    pre.dataset.lang = ''
    code.textContent = lines.join('\n') || '\u200b'
    pre.append(code)
    src.replaceWith(pre)
    return pre
  }
  function mergeList(el) {
    const p = el.previousElementSibling, n = el.nextElementSibling
    if (p?.tagName === el.tagName) { p.append(...el.children); el.remove(); el = p }
    if (n?.tagName === el.tagName) { el.append(...n.children); n.remove() }
  }
  /** 把 leaf 转为指定块类型，返回新元素（保持光标文本偏移） */
  function convert(leaf, kind) {
    const cur = kindOf(leaf)
    if (!cur || cur === kind) return leaf
    const off = (() => { const r = rng(); return r && leaf.contains(r.startContainer) ? lenBefore(leaf) : null })()
    let out
    if (cur === 'pre') {
      const lines = leaf.textContent.replace(ZW,'').split('\n')
      const divs = lines.map(t => { const d = newEl('div'); d.append(t ? document.createTextNode(t) : newEl('br')); return d })
      leaf.replaceWith(...divs)
      out = divs[0]
      if (kind !== 'p') out = convert(out,kind)
      else { setCaret(out,0); return out }
    } else if (cur === 'ul' || cur === 'ol' || cur === 'task') {
      if (kind === 'task' || kind === 'ul' || kind === 'ol') {
        const list = leaf.parentElement
        if (kind === 'task') { if (!taskOf(leaf)) leaf.prepend(box()) }
        else {
          const b = leaf.firstElementChild
          if (b?.classList.contains('sd-box')) b.remove()
          const want = kind === 'ol' ? 'OL' : 'UL'
          if (list.tagName !== want) {
            const nl2 = newEl(want.toLowerCase())
            nl2.append(...list.children)
            list.replaceWith(nl2)
          }
        }
        out = leaf
      } else {
        let li = leaf
        while (li.parentElement.parentElement?.closest('li')) li = outdent(li)
        out = liToDiv(li)
        if (kind !== 'p') out = convert(out,kind)
      }
    } else if (cur === 'quote' && kind !== 'p') {
      out = convert(quoteToDiv(leaf),kind)
    } else {
      let src = leaf
      if (cur === 'quote') src = quoteToDiv(leaf)
      if (kind === 'p') {
        if (src.tagName !== 'DIV') { const d = newEl('div'); d.append(...src.childNodes); keepEnd(src,d); src.replaceWith(d); src = d }
        src.classList.remove('sd-raw')
        out = src
      } else if (/^h[1-6]$/.test(kind)) {
        const h = newEl(kind)
        h.append(...src.childNodes)
        keepEnd(src,h)
        src.replaceWith(h)
        out = h
      } else if (kind === 'ul' || kind === 'ol' || kind === 'task') {
        const li = newEl('li')
        if (kind === 'task') li.append(box())
        li.append(...src.childNodes)
        keepEnd(src,li)
        const list = newEl(kind === 'ol' ? 'ol' : 'ul')
        list.append(li)
        src.replaceWith(list)
        mergeList(list)
        out = li
      } else if (kind === 'quote') {
        const d = newEl('div')
        d.append(...src.childNodes)
        keepEnd(src,d)
        const q = newEl('blockquote')
        q.append(d)
        src.replaceWith(q)
        const p = q.previousElementSibling, n = q.nextElementSibling
        let t = q
        if (p?.tagName === 'BLOCKQUOTE') { p.append(...q.children); q.remove(); t = p }
        if (n?.tagName === 'BLOCKQUOTE') { t.append(...n.children); n.remove() }
        out = d
      } else if (kind === 'pre') {
        out = toPre(src,[inl(src)])
      }
    }
    fixEmpty(out)
    if (out.tagName === 'PRE') { const c = out.firstChild; setCaret(c.firstChild || c,(off ?? 0) > (c.textContent.length) ? c.textContent.length : (off ?? 0)) }
    else if (off != null) posAt(out,off); else caretEnd(out)
    return out
  }
  function selLeaves() {
    const r = rng()
    if (!r) return []
    const a = leafOf(r.startContainer), b = leafOf(r.endContainer)
    if (!a) return []
    if (r.collapsed || a === b) return [a]
    const list = [...area.querySelectorAll('div,h1,h2,h3,h4,h5,h6,li')].filter(e => r.intersectsNode(e) && !e.querySelector('div,h1,h2,h3,h4,h5,h6'))
    if (b && b !== a) {
      const cr = contentRange(b)
      cr.setEnd(r.endContainer,r.endOffset)
      if (!cr.toString() && list.at(-1) === b) list.pop()
    }
    return list
  }
  function setBlock(kind) {
    area.focus()
    const leaves = selLeaves()
    if (!leaves.length) return
    if (kind === 'pre' && leaves.length > 1 && leaves.every(l => ['p','quote'].includes(kindOf(l)))) {
      const lines = leaves.map(l => inl(l))
      const pre = toPre(leaves[0],lines)
      for (const l of leaves.slice(1)) l.remove()
      setCaret(pre.firstChild.firstChild,0)
      return commit()
    }
    const target = leaves.every(l => kindOf(l) === kind) ? 'p' : kind
    const outs = []
    for (const l of leaves) if (l.isConnected) outs.push(convert(l,target))
    if (outs.length > 1) {
      const a = contentRange(outs[0]), z = contentRange(outs.at(-1))
      getSelection().setBaseAndExtent(a.startContainer,a.startOffset,z.endContainer,z.endOffset)
    }
    commit()
  }

  /* —— 行内格式化 —— */
  function insertHtml(r, html, after = true) {
    r.deleteContents()
    const t = document.createElement('template')
    t.innerHTML = html
    const frag = t.content, last = frag.lastChild
    r.insertNode(frag)
    hydrate(area,o)
    if (last && after) {
      const z = document.createTextNode('\u200b')
      last.after(z)
      setCaret(z,1)
    }
  }
  function wrapCode() {
    const r = rng()
    if (!r) return
    const inCode = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest('code')
    if (inCode && !inCode.closest('pre')) { const s = inCode.textContent; inCode.replaceWith(document.createTextNode(s)); return commit() }
    if (r.collapsed) {
      const code = newEl('code')
      code.textContent = '\u200b'
      r.insertNode(code)
      setCaret(code.firstChild,1)
      return commit()
    }
    const a = leafOf(r.startContainer), b = leafOf(r.endContainer)
    if (a !== b) return toast('行内代码只能作用于同一行')
    const code = newEl('code')
    code.append(r.extractContents())
    r.insertNode(code)
    const n = rng()
    n?.selectNodeContents(code)
    commit()
  }
  function toggleInline(cmd) {
    area.focus()
    const collapsed = rng()?.collapsed
    document.execCommand(cmd === 'strike' ? 'strikeThrough' : cmd)
    if (!collapsed) commit()
    else syncBar()
  }
  let savedRange = null
  function askLink() {
    const r = rng()
    if (!r) return
    savedRange = r.cloneRange()
    const label = r.toString()
    const form = document.createElement('form')
    form.className = 'sd-pop sd-linkbox'
    form.innerHTML = `<input type="text" placeholder="链接地址：https://… 或 assets/文件" aria-label="链接地址" value="${esc(/^https?:\/\//.test(label) ? label : '')}"><button type="submit" class="sd-ok">确定</button>`
    host.append(form)
    const b = savedRange.getBoundingClientRect()
    form.style.left = Math.max(8,Math.min(b.left || 40,innerWidth-340))+'px'
    form.style.top = ((b.bottom || 120)+6)+'px'
    const input = form.firstChild
    const done = apply => {
      form.remove()
      area.focus()
      const s = getSelection()
      s.removeAllRanges()
      s.addRange(savedRange)
      const url = input.value.trim()
      if (!apply || !url) return
      const rr = rng()
      if (!rr) return
      const text = (label || url).replace(/[\[\]\n]/g,' ')
      insertHtml(rr,inline(`[${text}](${url.replace(/\s/g,'%20')})`,esc,o))
      commit()
    }
    form.onsubmit = e => { e.preventDefault(); done(true) }
    form.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false) } }
    input.onblur = () => setTimeout(() => form.isConnected && !form.contains(document.activeElement) && done(false),120)
    input.focus()
    input.select()
  }

  /* —— 表格 —— */
  const cellOf = node => (node?.nodeType === 1 ? node : node?.parentElement)?.closest('td,th')
  function addRow(table, after) {
    const w = table.rows[0].cells.length, tr = newEl('tr')
    for (let i = 0; i < w; i++) {
      const td = newEl('td')
      td.append(newEl('br'))
      const a = (table.dataset.align || '').split(',')[i]
      if (a && a !== 'n') td.style.textAlign = {l:'left',c:'center',r:'right'}[a]
      tr.append(td)
    }
    if (after && after.parentElement.tagName === 'TBODY') after.after(tr)
    else (table.tBodies[0] || table.createTBody()).append(tr)
    return tr
  }
  function tableOp(op) {
    area.focus()
    const r = rng(), cell = r && cellOf(r.startContainer)
    if (!cell) return
    const table = cell.closest('table'), row = cell.parentElement, ci = cell.cellIndex
    const al = (table.dataset.align || '').split(',')
    if (op === 'row+') caretStart(addRow(table,row).cells[ci])
    else if (op === 'row-') {
      if (row.parentElement.tagName === 'THEAD') return toast('表头行不能删除')
      const next = row.nextElementSibling || row.previousElementSibling || table.rows[0]
      row.remove()
      caretStart(next.cells[Math.min(ci,next.cells.length-1)])
    } else if (op === 'col+') {
      for (const tr of table.rows) {
        const c = newEl(tr.parentElement.tagName === 'THEAD' ? 'th' : 'td')
        c.append(newEl('br'))
        tr.cells[ci].after(c)
      }
      al.splice(ci+1,0,'n')
      table.dataset.align = al.join(',')
      caretStart(row.cells[ci+1])
    } else if (op === 'col-') {
      if (row.cells.length < 2) return toast('至少保留一列')
      for (const tr of table.rows) tr.cells[ci]?.remove()
      al.splice(ci,1)
      table.dataset.align = al.join(',')
      caretStart(row.cells[Math.min(ci,row.cells.length-1)])
    }
    commit()
  }
  function cellMove(cell, step, add) {
    const table = cell.closest('table'), all = [...table.querySelectorAll('th,td')]
    let i = all.indexOf(cell)+step
    if (i < 0) return
    if (i >= all.length) {
      if (!add) return
      addRow(table)
      all.push(...table.rows[table.rows.length-1].cells)
    }
    caretStart(all[i])
  }
  function buildTable() {
    const t = newEl('table')
    t.dataset.align = 'n,n,n'
    const row = tag => { const tr = newEl('tr'); for (let i = 0; i < 3; i++) { const c = newEl(tag); c.append(newEl('br')); tr.append(c) } return tr }
    t.append(newEl('thead'),newEl('tbody'))
    t.firstChild.append(row('th'))
    t.lastChild.append(row('td'),row('td'))
    return t
  }

  /* —— 回车 / 退格 / Tab —— */
  function enterPre(pre) {
    const r = rng(), code = pre.firstChild
    const before = (() => { const c = document.createRange(); c.selectNodeContents(code); c.setEnd(r.startContainer,r.startOffset); return c.toString().replace(ZW,'') })()
    const all = code.textContent.replace(ZW,'')
    if (before === all && all.includes('\n') && /^[ \t]*$/.test(all.slice(all.lastIndexOf('\n')+1))) {
      const t = all.slice(0,all.lastIndexOf('\n'))
      code.textContent = t || '\u200b'
      let nx = pre.nextElementSibling
      if (!nx || nx.tagName !== 'DIV' || !isEmptyLeaf(nx)) { nx = newDiv(); pre.after(nx) }
      nx.removeAttribute('data-guard')
      caretStart(nx)
      return commit()
    }
    const line = before.slice(before.lastIndexOf('\n')+1)
    const text = '\n'+line.match(/^[ \t]*/)[0]
    insertPlain(text)
    commit(true)
  }
  /** 在光标处插入纯文本（保持单个文本节点） */
  function insertPlain(text) {
    const r = rng()
    if (!r) return
    r.deleteContents()
    const host2 = r.startContainer
    if (host2.nodeType === 3) {
      const o2 = r.startOffset
      host2.data = host2.data.slice(0,o2)+text+host2.data.slice(o2)
      setCaret(host2,o2+text.length)
    } else {
      const t = document.createTextNode(text)
      r.insertNode(t)
      setCaret(t,text.length)
    }
  }
  function splitLeaf(leaf, mk) {
    const r = rng()
    const cr = contentRange(leaf)
    cr.setStart(r.startContainer,r.startOffset)
    const frag = cr.extractContents()
    const nu = mk()
    nu.append(frag)
    pruneEmpty(leaf)
    pruneEmpty(nu)
    if (leaf.tagName === 'LI') for (const sub of [...leaf.children].filter(isSubList)) nu.append(sub)
    fixEmpty(leaf)
    fixEmpty(nu)
    leaf.after(nu)
    caretStart(nu)
    return nu
  }
  function enter() {
    let r = rng()
    if (!r) return
    if (!r.collapsed) { document.execCommand('delete'); r = rng() }
    const leaf = leafOf(r.startContainer)
    if (!leaf) { normalize(); return }
    const tag = leaf.tagName
    if (tag === 'PRE') return enterPre(leaf)
    if (tag === 'TD' || tag === 'TH') { cellMove(leaf,leaf.parentElement.cells.length,true); return commit() }
    const empty = isEmptyLeaf(leaf)
    if (tag === 'LI') {
      if (empty) {
        if (leaf.parentElement.parentElement?.closest('li')) { outdent(leaf); caretStart(leaf) }
        else caretStart(liToDiv(leaf))
      } else splitLeaf(leaf,() => { const li = newEl('li'); if (taskOf(leaf)) li.append(box()); return li })
      return commit()
    }
    if (tag === 'DIV' && leaf.parentElement.tagName === 'BLOCKQUOTE') {
      if (empty) caretStart(quoteToDiv(leaf)); else splitLeaf(leaf,() => newEl('div'))
      return commit()
    }
    if (tag === 'DIV' && !leaf.classList.contains('sd-raw')) {
      const t = inl(leaf).trim()
      let m
      if (/^([-*_])(?:\s*\1){2,}$/.test(t) && !/^[-*_]$/.test(t)) {
        const hr = newEl('hr')
        keepEnd(leaf,hr)
        leaf.replaceWith(hr)
        const d = newDiv()
        hr.after(d)
        caretStart(d)
        return commit()
      }
      if ((m = t.match(/^(`{3,}|~{3,})([^`\s]*)$/))) {
        const pre = toPre(leaf,[''])
        pre.dataset.lang = m[2]
        keepEnd(leaf,pre)
        setCaret(pre.firstChild.firstChild,0)
        return commit()
      }
    }
    if (/^H[1-6]$/.test(tag) && !empty && atStart(leaf)) {
      leaf.before(newDiv())
      return commit()
    }
    splitLeaf(leaf,() => newEl('div'))
    commit()
  }
  function backspace(e) {
    const r = rng()
    if (!r || !r.collapsed) return false
    const leaf = leafOf(r.startContainer)
    if (!leaf || !atStart(leaf)) return false
    const tag = leaf.tagName
    let handled = true
    if (tag === 'LI') {
      if (leaf.parentElement.parentElement?.closest('li')) { outdent(leaf); caretStart(leaf) }
      else { const d = liToDiv(leaf); caretStart(d) }
    } else if (/^H[1-6]$/.test(tag)) convert(leaf,'p')
    else if (tag === 'DIV' && leaf.parentElement.tagName === 'BLOCKQUOTE') caretStart(quoteToDiv(leaf))
    else if (tag === 'DIV' && leaf.parentElement === area) {
      const prev = leaf.previousElementSibling
      if (!prev) return false
      if (prev.tagName === 'HR') prev.remove()
      else if (prev.matches('pre,table')) {
        if (isEmptyLeaf(leaf)) leaf.remove()
        if (prev.tagName === 'PRE') { const c = prev.firstChild; setCaret(c.lastChild || c,(c.lastChild?.data || '').length) }
        else caretEnd(prev.rows[prev.rows.length-1].cells[prev.rows[0].cells.length-1] || prev.rows[0].cells[0])
      } else {
        let t = prev
        if (isSubList(t)) {
          for (;;) {
            const li = t.lastElementChild, sub = [...li.children].reverse().find(isSubList)
            if (sub) t = sub; else { t = li; break }
          }
        } else if (t.tagName === 'BLOCKQUOTE') t = t.lastElementChild
        const pos = contentRange(t).toString().length
        for (const n of own(t)) if (n.nodeName === 'BR') n.remove()
        const sub = t.tagName === 'LI' ? [...t.children].find(isSubList) : null
        for (const n of [...leaf.childNodes]) if (n.nodeName !== 'BR') t.insertBefore(n,sub || null)
        leaf.remove()
        fixEmpty(t)
        posAt(t,pos)
      }
    } else handled = false
    if (handled) commit()
    return handled
  }

  function tab(shift) {
    const r = rng()
    if (!r) return false
    const leaf = leafOf(r.startContainer)
    if (!leaf) return false
    const tag = leaf.tagName
    if (tag === 'TD' || tag === 'TH') { cellMove(leaf,shift ? -1 : 1,!shift); commit(); return true }
    if (tag === 'LI') {
      const off = lenBefore(leaf)
      if (shift) { if (leaf.parentElement.parentElement?.closest('li')) outdent(leaf) }
      else indent(leaf)
      posAt(leaf,off)
      commit()
      return true
    }
    if (shift) return true
    if (!r.collapsed) document.execCommand('delete')
    insertPlain('  ')
    commit(true)
    return true
  }

  /* —— 实时渲染：块标记与行内标记 —— */
  function blockMarkdown() {
    const r = rng()
    if (!r || !r.collapsed) return false
    const leaf = leafOf(r.startContainer)
    if (!leaf) return false
    const before = textBefore(leaf).toString().replace(ZW,'')
    if (leaf.tagName === 'LI' && !taskOf(leaf)) {
      const t = before.match(/^\[([ xX]?)\] $/)
      if (t && inl(leaf).replace(/^\[[ xX]?\]\s*/,'') === inl(leaf).slice(t[0].length)) {
        const cr = textBefore(leaf)
        cr.deleteContents()
        const b = box()
        if (t[1] && t[1] !== ' ') b.setAttribute('checked','')
        leaf.prepend(b)
        fixEmpty(leaf)
        caretStart(leaf)
        return true
      }
      return false
    }
    if (leaf.tagName !== 'DIV' || leaf.parentElement !== area || leaf.classList.contains('sd-raw')) return false
    const m = before.replace(/\u00a0/g,' ').match(/^(#{1,6}|[-*+]|\d{1,9}[.)]|>|[-*+] \[[ xX]?\]) $/)
    if (!m) return false
    const mk = m[1]
    const cr = textBefore(leaf)
    cr.deleteContents()
    pruneEmpty(leaf)
    fixEmpty(leaf)
    let nu
    if (mk[0] === '#') nu = convert(leaf,'h'+mk.length)
    else if (mk === '>') nu = convert(leaf,'quote')
    else if (/^\d/.test(mk)) {
      nu = convert(leaf,'ol')
      const n = parseInt(mk,10)
      if (n !== 1) nu.parentElement.setAttribute('start',n)
    } else if (mk.length > 1) {
      nu = convert(leaf,'task')
      if (/x/i.test(mk)) nu.firstElementChild.setAttribute('checked','')
    } else nu = convert(leaf,'ul')
    return true
  }
  const RULES = [
    [/(?<!`)`([^`]+)`$/,1],
    [/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/,0],
    [/~~([^~\s](?:[^~]*[^~\s])?)~~$/,0],
    [/(^|[^*\w\\])\*([^*\s](?:[^*]*[^*\s])?)\*$/,2],
    [/!?\[([^\]\n]+)\]\(([^\s)]+)\)$/,0]
  ]
  function inlineMarkdown(ch) {
    if (!/[`*~)]/.test(ch || '')) return false
    const s = getSelection()
    if (!s.rangeCount || !s.isCollapsed) return false
    const node = s.anchorNode
    if (node?.nodeType !== 3 || node.parentElement.closest('code,pre,.sd-raw,a')) return false
    const off = s.anchorOffset, head = node.data.slice(0,off)
    for (const [re,kind] of RULES) {
      const m = head.match(re)
      if (!m) continue
      const lead = kind === 2 ? m[1].length : 0
      const md = m[0].slice(lead)
      const at = m.index+lead
      const frag = document.createElement('template')
      frag.innerHTML = inline(md,esc,o)
      const rest = node.data.slice(off)
      node.data = node.data.slice(0,at)
      const z = document.createTextNode('\u200b'+rest)
      node.after(z)
      node.after(frag.content)
      hydrate(area,o)
      setCaret(z,1)
      return true
    }
    return false
  }

  /* —— / 命令菜单 —— */
  const commands = [
    {label:'标题 1', hint:'#', icon:'heading', kw:'h1 heading 标题 一级', run:l => convert(l,'h1')},
    {label:'标题 2', hint:'##', icon:'heading', kw:'h2 heading 标题 二级', run:l => convert(l,'h2')},
    {label:'标题 3', hint:'###', icon:'heading', kw:'h3 heading 标题 三级', run:l => convert(l,'h3')},
    {label:'无序列表', hint:'-', icon:'insertUnorderedList', kw:'ul bullet list 列表 无序', run:l => convert(l,'ul')},
    {label:'有序列表', hint:'1.', icon:'insertOrderedList', kw:'ol number list 列表 有序', run:l => convert(l,'ol')},
    {label:'任务列表', hint:'- [ ]', icon:'task', kw:'task todo checkbox 待办 任务 清单', run:l => convert(l,'task')},
    {label:'引用', hint:'>', icon:'blockquote', kw:'quote 引用 注意', run:l => convert(l,'quote')},
    {label:'代码块', hint:'```', icon:'codeblock', kw:'code pre 代码', run:l => { const p = convert(l,'pre'); return p }},
    {label:'表格', hint:'3×3', icon:'template', kw:'table 表格', run:l => replaceLeaf(l,buildTable())},
    {label:'分割线', hint:'---', icon:'hr', kw:'hr divider 分割 分隔', run:l => replaceLeaf(l,newEl('hr'))},
    {label:'插入静态资源', hint:'@', icon:'at', kw:'asset file image 资源 附件 图片 引用', if:() => !!options.assets, run:l => { fillText(l,'@'); return 'at' }},
    {label:'今天日期', hint:today(), icon:'date', kw:'date today 日期 今天', run:l => { fillText(l,today()); return 'keep' }},
    {label:'引用 AR', hint:'AR-', icon:'ref', kw:'ar requirement 需求 引用', run:l => { fillText(l,'AR-'); return 'keep' }},
    {label:'引用问题单', hint:'ISS-', icon:'ref', kw:'issue bug 问题单 缺陷 引用', run:l => { fillText(l,'ISS-'); return 'keep' }},
    {label:'待确认事项', hint:'- [ ]', icon:'task', kw:'todo confirm 待确认 问题 待办', run:l => { const li = convert(l,'task'); fillText(li,'待确认：'); return 'keep' }},
    {label:'注意事项', hint:'> **注意**', icon:'blockquote', kw:'note warning 注意 提示', run:l => { const q = convert(l,'quote'); fillText(q,'**注意**：'); return 'keep' }}
  ].filter(c => !c.if || c.if())
  function fillText(leaf, text) {
    fixEmpty(leaf)
    for (const n of own(leaf)) n.remove()
    const t = document.createTextNode(text.replace(/\*\*([^*]+)\*\*/g,'$1'))
    leaf.insertBefore(t,(leaf.tagName === 'LI' ? [...leaf.children].find(isSubList) : null) || null)
    setCaret(t,t.data.length)
    if (/\*\*/.test(text)) {
      const b = document.createElement('strong')
      b.textContent = text.match(/\*\*([^*]+)\*\*/)[1]
      t.data = text.replace(/\*\*[^*]+\*\*/,'')
      t.before(b)
      setCaret(t,t.data.length)
    }
  }
  function replaceLeaf(leaf, node) {
    if (leaf.parentElement !== area) leaf = convert(leaf,'p')
    keepEnd(leaf,node)
    leaf.replaceWith(node)
    if (node.tagName === 'HR') { const d = newDiv(); node.after(d); caretStart(d) }
    else { const c = node.querySelector('th,td'); caretStart(c) }
    return node
  }
  function probeSlash() {
    const r = rng()
    if (!r || !r.collapsed) return null
    const leaf = leafOf(r.startContainer)
    if (!leaf || /^(PRE|TD|TH)$/.test(leaf.tagName) || leaf.classList.contains('sd-raw')) return null
    const t = textBefore(leaf,r).toString().replace(ZW,'')
    const m = t.match(/^\/([^\s/]{0,14})$/)
    if (!m) return null
    const rect = (() => { const rr = r.getBoundingClientRect(); return rr.height ? rr : leaf.getBoundingClientRect() })()
    return {leaf, filter:m[1].toLowerCase(), box:{x:rect.left, y:rect.bottom, top:rect.top}}
  }
  function openSlash(p) {
    const rank = c => c.label.toLowerCase().startsWith(p.filter) ? 0 : c.label.toLowerCase().includes(p.filter) ? 1 : 2
    const list = commands.filter(c => !p.filter || fuzzy(c.label+' '+c.kw+' '+c.hint,p.filter)).sort((x,y) => !p.filter ? 0 : rank(x)-rank(y))
    slash = p
    pop.show('slash',list.map(c => ({...c, group:''})),p.box,pick => runCommand(pick),'无匹配命令')
  }
  function runCommand(cmd) {
    const p = slash
    pop.hide()
    slash = null
    if (!p || !p.leaf.isConnected) return
    area.focus()
    const r = rng()
    let leaf = p.leaf
    if (r) { const cr = textBefore(leaf,r); cr.deleteContents() }
    fixEmpty(leaf)
    caretStart(leaf)
    const res = cmd.run(leaf)
    if (res === 'at') { commit(); setTimeout(() => probeAt(), 0); return }
    commit()
  }

  /* —— @ 静态资源菜单 —— */
  async function collectAssets() {
    if (!assetCache) assetCache = ((await options.assets()) || []).filter(a => a.name !== '.gitkeep')
    return assetCache
  }
  function filterAssets(q) {
    const cur = dirOf(options.docPath)
    q = q.trim().toLowerCase()
    const list = assetCache.filter(a => !q || fuzzy(`${a.name} ${a.rel} ${a.owner?.code || ''} ${a.owner?.title || ''}`,q))
    list.sort((a,b) => {
      const sa = a.path.startsWith(cur) ? 0 : 1, sb = b.path.startsWith(cur) ? 0 : 1
      return sa-sb || (ownerOrder[a.owner?.type] ?? 9)-(ownerOrder[b.owner?.type] ?? 9) || (a.owner?.code || '').localeCompare(b.owner?.code || '') || a.rel.localeCompare(b.rel)
    })
    return list.slice(0,80).map(a => ({
      label:a.name, hint:a.rel !== a.name ? a.rel : fmtSize(a.size || 0), icon:IMG.test(a.name) ? 'image' : 'file',
      group:`${ownerLabel[a.owner?.type] || '资源'} · ${a.owner?.code || ''} ${a.owner?.title || ''}`.trim()+(a.path.startsWith(cur) ? '（当前）' : ''),
      thumb:IMG.test(a.name) && (a.size || 0) < 1.5*1024*1024 && ctx.api ? img => loadImage(ctx.api,a.path).then(u => { img.src = u }).catch(() => { img.replaceWith(Object.assign(document.createElement('span'),{innerHTML:icon('image')})) }) : null,
      asset:a
    }))
  }
  function probeAtRich() {
    const s = getSelection()
    if (!s.rangeCount || !s.isCollapsed) return null
    const node = s.anchorNode
    if (node?.nodeType !== 3 || node.parentElement.closest('pre,code,.sd-raw,a') || !area.contains(node)) return null
    const m = node.data.slice(0,s.anchorOffset).match(/(?:^|[\s(（\u200b])@([^\s@]{0,24})$/)
    if (!m) return null
    const range = s.getRangeAt(0).cloneRange()
    const start = s.anchorOffset-m[1].length-1
    range.setStart(node,start)
    const rect = range.getBoundingClientRect()
    const rr = rect.height ? rect : node.parentElement.getBoundingClientRect()
    return {mode:'rich', node, start, filter:m[1], box:{x:rr.left, y:rr.bottom, top:rr.top}}
  }
  function probeAtSource() {
    if (source.selectionStart !== source.selectionEnd) return null
    const m = source.value.slice(0,source.selectionStart).match(/(?:^|[\s(（])@([^\s@]{0,24})$/)
    if (!m) return null
    return {mode:'raw', start:source.selectionStart-m[1].length-1, filter:m[1], box:caretBox(source)}
  }
  async function openAt(p) {
    atState = p
    try { await collectAssets() } catch (err) { closeAt(); toast(err.message); return }
    if (!atState) return
    const items = filterAssets(p.filter)
    pop.show('at',items,p.box,item => insertAsset(item.asset),assetCache.length ? '无匹配资源' : '暂无静态资源，可先在右侧「静态资源」中上传')
  }
  function closeAt() { atState = null; if (pop.kind === 'at') pop.hide() }
  function probeAt() {
    if (!options.assets) return
    const p = source.hidden ? probeAtRich() : probeAtSource()
    if (p) openAt(p); else closeAt()
  }
  function insertAsset(asset) {
    const p = atState
    closeAt()
    if (!p) return
    const ref = assetRef(asset,options.docPath)
    const md = `${IMG.test(asset.name) ? '!' : ''}[${assetLabel(asset.name)}](${ref})`
    if (p.mode === 'raw') {
      source.focus()
      source.setRangeText(md,p.start,source.selectionEnd,'end')
      source.dispatchEvent(new Event('input',{bubbles:true}))
      return
    }
    area.focus()
    const s = getSelection()
    if (!p.node.isConnected) return
    const r = document.createRange()
    r.setStart(p.node,p.start)
    r.setEnd(p.node,Math.max(p.start+1,s.anchorNode === p.node ? s.anchorOffset : p.node.data.length))
    insertHtml(r,inline(md,esc,o))
    commit()
  }

  /* —— 粘贴 / 拖放 —— */
  const isCurrentSurface = surface => host.isConnected && surface.parentElement === host && !surface.closest('[hidden],[inert]') &&
    (surface === area ? area.isContentEditable : !source.readOnly && !source.disabled)
  const clearFileDrag = () => { area.classList.remove('sd-file-over'); source.classList.remove('sd-file-over') }
  const imageBusy = '图片正在上传，请稍候再试。'
  let importing = false, imagePending = false
  async function importTextFile(file, surface) {
    importing = true
    const start = revision
    const stillCurrent = () => {
      if (!isCurrentSurface(surface)) return false
      if (revision === start) return true
      toast('编辑状态已变化，请重新拖入文件。')
      return false
    }
    try {
      const text = await readDropText(file)
      if (!stillCurrent()) return
      const confirmed = await confirmDialog({
        title:'替换当前正文？',
        message:`用「${file.name}」的全部内容替换当前正文。替换后将自动保存。`,
        confirmLabel:'替换正文', cancelLabel:'取消', danger:true
      })
      if (confirmed && stillCurrent()) replace(text)
    } catch (err) {
      if (isCurrentSurface(surface)) toast(err.message)
    } finally { importing = false }
  }

  function bindFileDrop(surface) {
    const over = e => {
      const dt = e.dataTransfer
      if (!isCurrentSurface(surface) || !hasDragFiles(dt)) return
      e.preventDefault()
      // 接收文件拖放（包括不支持的文件），以便阻止导航并告知原因。
      dt.dropEffect = 'copy'
      surface.classList.add('sd-file-over')
    }
    surface.addEventListener('dragenter',over)
    surface.addEventListener('dragover',over)
    surface.addEventListener('dragleave',e => {
      if (!(e.relatedTarget instanceof Node) || !surface.contains(e.relatedTarget)) surface.classList.remove('sd-file-over')
    })
    surface.addEventListener('drop',e => {
      clearFileDrag()
      if (!isCurrentSurface(surface)) return
      const dt = e.dataTransfer
      if (!hasDragFiles(dt)) {
        if (surface === area) e.preventDefault()
        return
      }
      e.preventDefault()
      e.stopPropagation()
      const files = Array.from(dt.files || [])
      const items = Array.from(dt.items || []).filter(item => item.kind === 'file')
      if (files.length > 1 || items.length > 1) return toast('一次只能拖入一个文件，请逐个导入。')
      if (items.some(item => item.webkitGetAsEntry?.()?.isDirectory)) return toast('不支持拖入文件夹，请拖入单个文本文件。')
      const file = files[0]
      if (!file) return toast('未能读取拖入的文件，请拖入单个本地文本文件。')
      if (importing) return toast('正在导入文本文件，请稍候。')
      if (imagePending) return toast(imageBusy)
      const type = fileType(file)
      if (isImageFile(file,type) && options.onPasteImage) {
        if (surface === area) return void startImage(file,surface)
        return toast('请切换到可视化编辑后拖入图片。')
      }
      if (!isTextFile(file,type)) return toast('不支持此文件类型，请拖入 Markdown、TXT、JSON、CSV 等文本文件。')
      void importTextFile(file,surface)
    })
  }

  function imageRange() {
    const r = rng()
    if (!r) return null
    const el = n => n.nodeType === 1 ? n : n.parentElement
    const allowed = n => {
      const e = el(n)
      if (e.closest('pre,code,.sd-raw,a,.sd-xlink,[contenteditable=false]')) return false
      // These inline atoms must not be inserted directly into list/table structure.
      return e === area || e.tagName === 'BLOCKQUOTE' ||
        (leafOf(e) && !e.matches('ul,ol,table,thead,tbody,tfoot,tr,hr'))
    }
    return [r.startContainer,r.endContainer,r.commonAncestorContainer].every(allowed) ? r : null
  }

  const imageSelection = surface => {
    if (surface === source) return [source.selectionStart,source.selectionEnd,source.selectionDirection,source.value]
    const s = getSelection()
    return [s.anchorNode,s.anchorOffset,s.focusNode,s.focusOffset]
  }

  function startImage(file, surface) {
    if (!isCurrentSurface(surface)) return false
    if (imagePending) { toast(imageBusy); return false }
    if (importing) { toast('正在导入文本文件，请稍候。'); return false }
    if (typeof options.onPasteImage !== 'function') { toast('该文档不支持直接上传图片。'); return false }
    if (!file.size) { toast('图片为空，请重新复制或选择图片。'); return false }
    if (surface === area && !imageRange()) {
      toast('请将光标移到可插入图片的正文位置，或切换到 Markdown 源码。')
      return false
    }
    const start = revision, active = document.activeElement, selection = imageSelection(surface)
    pop.hide()
    slash = atState = null
    imagePending = true
    void uploadImage(file,surface,() => revision === start && document.activeElement === active &&
      imageSelection(surface).every((part,i) => part === selection[i]))
    return true
  }

  async function uploadImage(file, surface, samePosition) {
    try {
      const {asset} = await options.onPasteImage(file) ?? {}
      if (!isCurrentSurface(surface)) return
      if (typeof asset?.path !== 'string' || !ASSET_FULL.test(asset.path) || !IMG.test(asset.path) || typeof asset.rel !== 'string') {
        throw Error('未收到有效的图片资源路径，请检查「静态资源」后重试。')
      }
      assetCache = null
      const r = surface === area ? imageRange() : null
      // The upload is saved independently. Never restore an old selection over newer editing.
      if (!samePosition() || (surface === area && !r)) {
        return toast('图片已保存到「静态资源」。插入位置已变化，请用 @ 引用图片。')
      }
      const label = assetLabel(file.name || '') || '图片'
      const ref = assetRef(asset,options.docPath)
      if (surface === source) {
        source.setRangeText(`![${label}](${ref})`,source.selectionStart,source.selectionEnd,'end')
        source.dispatchEvent(new Event('input',{bubbles:true}))
      } else {
        insertHtml(r,linkHtml(true,label,ref,esc,o))
        commit()
      }
    } catch (err) {
      if (isCurrentSurface(surface)) toast(err?.message || '无法上传图片，请重试。')
    } finally { imagePending = false }
  }

  function bindPaste(surface) {
    surface.addEventListener('paste',e => {
      if (!isCurrentSurface(surface) || e.target.closest?.('[contenteditable=false]')) return
      const data = e.clipboardData
      const {file,image} = clipboardImage(data)
      if (file) {
        e.preventDefault()
        startImage(file,surface)
        return
      }
      if (image) toast('无法读取剪贴板中的图片，请重新复制后再试。')
      const text = data?.getData('text/plain')
      if (surface === area) {
        e.preventDefault()
        if (text) pasteText(text)
      } else if (image && !text) e.preventDefault()
      // Preserve the textarea's native plain-text paste and undo.
    })
  }
  function pasteText(text) {
    text = text.replace(ZW,'')
    let r = rng()
    if (!r) return
    if (!r.collapsed) { document.execCommand('delete'); r = rng() }
    const leaf = leafOf(r.startContainer)
    if (!leaf) return
    if (leaf.tagName === 'PRE') { insertPlain(text.replace(endings,'\n')); return commit() }
    if (leaf.tagName === 'TD' || leaf.tagName === 'TH' || !/[\r\n]/.test(text)) {
      insertPlain(leaf.tagName === 'TD' || leaf.tagName === 'TH' ? text.replace(endings,' ') : text)
      return commit()
    }
    const {nodes} = parse(text.replace(/(\r\n|\n|\r)+$/,''),esc,true,o)
    if (!nodes.length) return
    let anchor = leaf
    while (anchor.parentElement && anchor.parentElement !== area) anchor = anchor.parentElement
    const empty = isEmptyLeaf(leaf)
    const frag = document.createDocumentFragment()
    frag.append(...nodes)
    const lastIsText = !nodes.at(-1).matches('pre,table,hr')
    for (const n of nodes) if (n.dataset?.raw != null) n.dataset.end = nl
    if (empty && leaf === anchor) { keepEnd(leaf,nodes.at(-1)); leaf.replaceWith(frag) }
    else if (leaf.parentElement === area && !atEnd(leaf) && !atStart(leaf)) {
      const tail = splitLeaf(leaf,() => newEl(leaf.tagName === 'DIV' ? 'div' : 'div'))
      tail.before(frag)
    } else if (atStart(leaf) && !atEnd(leaf)) anchor.before(frag)
    else anchor.after(frag)
    finalize(area)
    hydrate(area,o)
    const tgt = nodes.at(-1)
    if (lastIsText) { const lf = tgt.tagName === 'UL' || tgt.tagName === 'OL' ? tgt.querySelectorAll('li') : null; caretEnd(lf ? lf[lf.length-1] : tgt.tagName === 'BLOCKQUOTE' ? tgt.lastElementChild : tgt) }
    commit()
  }

  /* —— 工具栏状态 —— */
  function syncBar() {
    if (source.hidden === false) return
    const r = rng()
    const leaf = r && leafOf(r.startContainer)
    const kind = leaf && kindOf(leaf)
    for (const b of bar.querySelectorAll('[data-format]')) {
      const k = b.dataset.format
      let on = false
      if (['h1','h2','h3','ul','ol','task','quote','pre'].includes(k)) on = kind === k
      else if (k === 'bold' || k === 'italic') {
        const n = r && (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)
        on = !!n?.closest(k === 'bold' ? 'strong,b' : 'em,i')
      }
      else if (k === 'table') on = !!(leaf && /^(TD|TH)$/.test(leaf.tagName))
      b.setAttribute('aria-pressed',on)
    }
    bar.querySelector('.sd-tbl').hidden = !(leaf && /^(TD|TH)$/.test(leaf.tagName))
  }
  const docSel = () => { if (host.isConnected) { syncBar(); if (pop.open) checkMenus() } else document.removeEventListener('selectionchange',docSel) }
  function checkMenus() {
    if (pop.kind === 'slash') { const p = probeSlash(); if (!p) { pop.hide(); slash = null } }
    else if (pop.kind === 'at' && source.hidden) { if (!probeAtRich()) closeAt() }
  }
  document.addEventListener('selectionchange',docSel)

  /* —— 显示 / 模式切换 —— */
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
  let model
  function display(value, raw) {
    revision++
    clearFileDrag()
    baseline = value
    area.hidden = raw
    source.hidden = !raw
    mode.setAttribute('aria-pressed',raw)
    mode.innerHTML = raw ? icon('edit')+'可视化编辑' : icon('source')+'Markdown 源码'
    for (const b of bar.querySelectorAll('[data-format],.sd-sep,.sd-tbl')) b.hidden = raw || (b.classList.contains('sd-tbl'))
    pop.hide()
    slash = atState = null
    if (raw) source.value = value
    else {
      model = markdown(area,value,esc,true,o)
      nl = value.match(endings)?.[0] || '\n'
      normalize()
      hist = []
      hi = -1
    }
    hint.textContent = raw ? '仅编辑正文，文档元数据由系统保留。' : ''
    hint.hidden = !hint.textContent
    const surface = raw ? source : area
    if (isCurrentSurface(surface)) {
      surface.focus()
      if (raw) source.setSelectionRange(0,0)
      else {
        const leaf = area.querySelector(LEAF)
        if (leaf) caretStart(leaf)
      }
      surface.scrollTop = surface.scrollLeft = 0
    }
    if (!raw) record()
    syncBar()
  }
  function replace(value) {
    display(value,!source.hidden)
    changed()
  }

  /* —— 事件 —— */
  function afterInput(e) {
    if (e.isComposing) { revision++; return }
    const t = e.inputType || ''
    let structural = false
    normalize()
    if (t === 'insertText' || t === 'insertCompositionText') {
      if (e.data === ' ' || e.data === '\u3000') structural = blockMarkdown()
      if (!structural) structural = inlineMarkdown(e.data)
    }
    if (/^insert/.test(t)) {
      const p = probeSlash()
      if (p && dismissed !== p.leaf) openSlash(p)
      else if (!p) dismissed = null
      if (!p) probeAt()
    } else if (/^delete/.test(t)) {
      if (pop.kind === 'slash') { const p = probeSlash(); if (p) openSlash(p); else { pop.hide(); slash = null } }
      else if (pop.kind === 'at') probeAt()
    }
    if (structural) { record(false); lastCo = false }
    else record(/^(insertText|deleteContent)/.test(t))
    syncBar()
    changed()
  }
  area.addEventListener('input',afterInput)
  area.addEventListener('compositionstart',() => { revision++ })
  area.addEventListener('compositionend',e => {
    setTimeout(() => afterInput({isComposing:false, inputType:'insertText', data:e.data ? e.data.slice(-1) : ''}),0)
  })
  area.addEventListener('beforeinput',e => {
    const t = e.inputType
    if (t === 'historyUndo') { e.preventDefault(); undo() }
    else if (t === 'historyRedo') { e.preventDefault(); redo() }
    else if (t === 'insertParagraph' || t === 'insertLineBreak') {
      if (e.isComposing) return
      e.preventDefault()
      enter()
    } else if (/^(insertFromDrop|insertFromPaste|format(?!Bold|Italic|Strike))/.test(t)) e.preventDefault()
  })
  area.addEventListener('keydown',e => {
    if (e.isComposing || e.keyCode === 229 || e.target !== area) return
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    if (mod && !e.altKey) {
      if (k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo() }
      else if (k === 'y') { e.preventDefault(); redo() }
      else if (k === 'b') { e.preventDefault(); toggleInline('bold') }
      else if (k === 'i') { e.preventDefault(); toggleInline('italic') }
      else if (k === 'k') { e.preventDefault(); askLink() }
      return
    }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      const leaf = leafOf(rng()?.startContainer)
      // Allow focus to reach thumbnails without removing table and list shortcuts.
      if ((leaf?.matches('li,td,th') || !area.querySelector('.sd-img[tabindex]')) && tab(e.shiftKey)) e.preventDefault()
    }
    else if (e.key === 'Backspace' && !mod && !e.altKey) { if (backspace(e)) e.preventDefault() }
  })
  // 菜单键盘处理放在捕获阶段，优先于其它处理；Esc 被菜单消费时阻止冒泡（避免 docs 退出编辑）
  host.addEventListener('keydown',e => {
    if (!pop.open || (e.target !== area && e.target !== source)) return
    const res = pop.key(e)
    if (res) {
      e.preventDefault()
      e.stopPropagation()
      if (res === 'esc') { if (pop.kind === 'slash') dismissed = slash?.leaf; slash = null; atState = null }
    }
  },true)
  area.addEventListener('change',e => {
    const b = e.target.closest?.('.sd-box')
    if (!b) return
    if (b.checked) b.setAttribute('checked',''); else b.removeAttribute('checked')
    commit()
  })
  area.addEventListener('click',e => {
    const a = e.target.closest?.('a[href]')
    if (a && !a.classList.contains('sd-chip') && (e.ctrlKey || e.metaKey) && /^(https?:|mailto:)/i.test(a.getAttribute('href'))) { e.preventDefault(); window.open(a.href,'_blank','noopener') }
  })
  bindFileDrop(area)
  bindFileDrop(source)
  bindPaste(area)
  bindPaste(source)
  area.addEventListener('blur',() => setTimeout(() => { if (!host.contains(document.activeElement)) { pop.hide(); slash = atState = null } },160))
  source.addEventListener('blur',() => setTimeout(() => { if (!source.hidden) closeAt() },160))
  area.addEventListener('cut',() => setTimeout(() => commit(),0))
  source.addEventListener('compositionstart',() => { revision++ })
  source.oninput = e => { changed(); if (!e.isComposing && !e.inputType?.startsWith('delete')) probeAt() }
  source.addEventListener('compositionend',() => probeAt())
  bar.onmousedown = e => { if (e.target.closest('button')) e.preventDefault() }
  bar.onclick = e => {
    const btn = e.target.closest('button')
    if (!btn) return
    if (btn === mode) {
      if (imagePending) return toast(imageBusy)
      try { display(read(),source.hidden) } catch (err) { toast(err.message) }
      return
    }
    const k = btn.dataset.format
    if (!k) return
    area.focus()
    if (!rng() || !leafOf(rng().startContainer)) {
      const ls = [...area.querySelectorAll('div:not([data-guard]),h1,h2,h3,h4,h5,h6,li')]
      if (ls.length) caretEnd(ls.at(-1))
    }
    if (k === 'undo') undo()
    else if (k === 'redo') redo()
    else if (k === 'bold' || k === 'italic' || k === 'strike') toggleInline(k)
    else if (k === 'icode') wrapCode()
    else if (k === 'link') askLink()
    else if (k === 'table' || k === 'hr') {
      const r = rng(), l = r && leafOf(r.startContainer)
      if (!l || /^(TD|TH)$/.test(l.tagName)) return
      const node = k === 'table' ? buildTable() : newEl('hr')
      let top = l
      while (top.parentElement && top.parentElement !== area) top = top.parentElement
      if (top === l && l.tagName === 'DIV' && isEmptyLeaf(l)) replaceLeaf(l,node)
      else {
        const d = newDiv()
        top.after(node,...(k === 'hr' ? [d] : []))
        caretStart(k === 'hr' ? d : node.querySelector('th'))
      }
      commit()
    } else if (k === 'asset') {
      const r = rng()
      if (!r) return
      { const rr = rng(), t = rr.startContainer; insertPlain((t.nodeType === 3 && rr.startOffset && /\S/.test(t.data[rr.startOffset-1]) ? ' ' : '')+'@') }
      probeAt()
    } else if (/^(row|col)[+-]$/.test(k)) tableOp(k)
    else setBlock(k)
  }
  source.addEventListener('keydown',e => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey && !pop.open && !e.isComposing) {
      e.preventDefault()
      source.setRangeText('  ',source.selectionStart,source.selectionEnd,'end')
      changed()
    }
  })
  display(initial,false)
  return {
    read,
    get imagePending() { return imagePending },
    dirty() {
      try { return read() !== initial } catch { return true }
    },
    replace
  }
}
