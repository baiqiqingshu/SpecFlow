// 列表通用展示：编号在标题上方（小字灰色），编号与标题都可一键复制。
// 复制由 main.mjs 的全局捕获监听处理：任意 [data-copy-text] 元素点击即复制，且不会触发所在行的点击。
const COPY = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M9 9h12v12H9zM15 6V3H3v12h3"/></svg>'
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))

// 单独的复制图标：label 为提示文字（如「编号」「标题」「路径」）
export const copyIcon = (text, label = '') => text ? `<i class="sf-cp" role="button" data-copy-text="${esc(text)}" title="复制${esc(label)}：${esc(text)}" aria-label="复制${esc(label)}">${COPY}</i>` : ''

// codeTitle(code, title, opts)
//   pre  : 放在编号前的 HTML（已转义），如类型标签
//   post : 放在标题后的 HTML（已转义），如状态标签
//   mark : 文本渲染函数（默认转义），检索高亮时传入 markText 包装
export function codeTitle(code, title, {pre = '', post = '', mark = esc} = {}) {
  const c = String(code ?? ''), t = String(title ?? '')
  return `<span class="sf-ct">${c || pre ? `<small class="sf-code">${pre}<span>${mark(c)}</span>${copyIcon(c,'编号')}</small>` : ''}<span class="sf-title"><span>${mark(t)}</span>${copyIcon(t,'标题')}${post}</span></span>`
}

export const dialogOpen = () => !!document.querySelector('dialog[open]')

let dialogId = 0
function askDialog({title, message, label, value, confirmLabel = '确定', cancelLabel = '取消', danger = false}, prompt) {
  return new Promise(resolve => {
    const opener = document.activeElement
    const dialog = document.createElement('dialog')
    const id = `sf-dialog-${++dialogId}`
    dialog.className = 'sf-dialog'
    dialog.setAttribute('aria-labelledby', `${id}-title`)
    if (message) dialog.setAttribute('aria-describedby', `${id}-message`)
    dialog.innerHTML = `<form method="dialog">
      <h2 id="${id}-title">${esc(title)}</h2>
      ${message ? `<p id="${id}-message">${esc(message)}</p>` : ''}
      ${prompt ? `<label>${esc(label)}<input type="text" autofocus></label>` : ''}
      <footer><button type="button" ${prompt ? '' : 'autofocus'}>${esc(cancelLabel)}</button>
      <button type="submit" value="confirm" class="${danger ? 'sf-dialog-danger' : 'primary'}">${esc(confirmLabel)}</button></footer>
    </form>`
    const input = dialog.querySelector('input')
    if (input) input.value = String(value ?? '')
    dialog.querySelector('[type=button]').onclick = () => dialog.close()
    dialog.onclose = () => {
      const confirmed = dialog.returnValue === 'confirm'
      dialog.remove()
      // showModal restores focus natively; fall back if focus otherwise lands on the page.
      if (document.activeElement === document.body && opener?.isConnected) opener.focus({preventScroll:true})
      resolve(prompt ? (confirmed ? input.value : null) : confirmed)
    }
    document.body.append(dialog)
    dialog.showModal()
    input?.select()
  })
}

export function confirmDialog({title = '确认操作', message, confirmLabel, cancelLabel, danger} = {}) {
  return askDialog({title,message,confirmLabel,cancelLabel,danger},false)
}

export function promptDialog({title = '输入信息', message, label = '名称', value, confirmLabel, cancelLabel} = {}) {
  return askDialog({title,message,label,value,confirmLabel,cancelLabel},true)
}
