export function render(el, ctx) {
  const {s, esc, copy, toast} = ctx
  const flows = Array.isArray(s?.workflows) ? s.workflows : []
  const routes = flows.filter(w => w.stage === '组合流程')
  const singles = flows.filter(w => w.stage !== '组合流程')
  const titles = new Map(singles.map(w => [w.id, w.title]))
  const preferred = ['准备','需求','评审','设计','开发','验证','交付','沉淀']
  const groups = []
  for (const w of singles) {
    let g = groups.find(x => x.stage === (w.stage || '其他'))
    if (!g) { g = {stage: w.stage || '其他', items: []}; groups.push(g) }
    g.items.push(w)
  }
  groups.sort((a,b) => {
    const ai = preferred.indexOf(a.stage), bi = preferred.indexOf(b.stage)
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi)
  })
  const example = command => `<div class="row"><code class="hp-cmd">${esc(command)}</code><button type="button" class="hp-copy" data-command="${esc(command)}">复制示例</button></div>`
  const intro = `<div class="intro"><h2>帮助</h2><div class="muted">已有 AR？按场景选一条组合流程，把示例中的 AR-001 换成实际编号，再发给 Agent。还没有 AR 时，先在「需求管理」建档。</div></div>
    <div class="grid">${routes.map(w => `<section class="card stack hp-card">
      <h2>${esc(w.title)}</h2><div>${esc(w.scene)}</div>${example(`/sf ${w.id} AR-001`)}
      <div class="muted">步骤：${esc(w.steps.map(id => titles.get(id) || id).join(' → '))}</div>
      ${w.id === 'quick' ? '<div>仅限非 strict 项目中的低风险改动。strict 项目请选择完整流程。</div>' : ''}
      ${w.id === 'full' ? '<div>使用本地工具：pptx-builder 制作评审 PPT，uml-studio 绘制 UML，webapp-testing 验证 Web 交互。</div>' : ''}
    </section>`).join('') || '<div class="muted">暂无组合流程，可展开下方单步命令。</div>'}</div>
    <section class="card hp-card"><h2>执行前确认</h2>
      <div class="row">${example('/sf help')}<span class="muted">在新会话中查看可用命令和用法。</span></div>
      <div class="hp-hint"><b>工具缺失：</b>没有 pptx-builder 时先给演示大纲，没有 uml-studio 时用文字描述设计，没有 webapp-testing 时列出手工验证步骤并标明未执行。缺少必要工具或证据时暂停对应步骤，不把草案当成已完成的结果。</div>
      <div class="hp-hint"><b>授权：</b>选择路线不等于授权。先核对目标、仓库和分支；写入、提交、推送、部署等操作须分别确认范围并取得授权，未授权时只给草案。</div>
    </section>`

  const steps = [
    ['连接 / 初始化规格仓','在「版本仓库」页填写本机规格仓路径和用户标识打开；只有内网 Git 地址时选空目录克隆，新团队可直接初始化空目录（默认 master 分支）。'],
    ['创建个人分支','创建 users/你的标识/主题 形式的个人分支并切换过去。master 与个人以外的分支均为只读，只有本人分支可写。'],
    ['创建项目与需求','在「项目管理」「需求管理」手动建档，或用 /sf project 和 /sf requirement 分别向 Agent 说明项目和需求，确认 IR、SR、AR 的层级与编号。'],
    ['在所属页面维护文档','展开 AR、项目或问题单，双击正文或点「编辑」即可修改。可粘贴截图插入图片，双击缩略图预览；也可拖入单个纯文本文件替换草稿。修改会自动保存，删除的受管文档可从本地 Git 历史恢复。'],
    ['复制指令给 Agent 执行','在右侧栏「工作流」或「技能工作流」页复制指令，粘贴到 OpenBitFun 等 Agent 中执行。上下文仅供本地预览，不随指令复制或发送；Agent 按需通过 CLI 的 context 子命令获取。'],
    ['保存自动提交，手动推送同步','每次保存都会自动提交到本地个人分支；推送需手动操作，在「版本仓库」页推送前可先「同步并合并」master。']
  ]
  const quick = `<section class="card hp-card"><h2>快速上手</h2><ol class="hp-steps">${steps.map((t,i) =>
    `<li><span class="hp-num" aria-hidden="true">${i+1}</span><div><b>${esc(t[0])}</b><div class="muted">${esc(t[1])}</div></div></li>`).join('')}</ol></section>`

  const chip = w => `<span class="hp-chip" title="${esc(w.title)}"><code>/sf ${esc(w.id)}</code><i>${esc(w.title)}</i></span>`
  const flow = groups.length ? `<div class="hp-flow" role="img" aria-label="研发流程图：${esc(groups.map(g => g.stage).join('，'))}">${groups.map((g,i) =>
    `${i ? `<svg class="hp-arrow" width="30" height="44" viewBox="0 0 30 44" aria-hidden="true"><path d="M4 22h18m0 0-7-7m7 7-7 7" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>` : ''}
    <div class="hp-node"><div class="hp-node-head"><b>${esc(g.stage)}</b><small>${g.items.length} 项</small></div><div class="hp-chips">${g.items.map(chip).join('')}</div></div>`).join('')}</div>`
    : `<div class="muted">工作流数据为空，无法绘制流程图。请检查规格仓 workflows 配置。</div>`
  const diagram = `<section class="card hp-card"><h2>研发流程图</h2><div class="muted">按 workflows.json 的 stage 分组，从左到右为典型推进顺序；窄屏可横向滚动。</div><div class="hp-scroll">${flow}</div></section>`

  const manual = `<section class="card hp-card"><h2>命令手册</h2>${groups.length ? groups.map(g => `
    <h3 class="hp-stage">${esc(g.stage)}</h3>
    <table class="hp-table"><thead><tr><th>命令</th><th>功能</th><th>输入</th><th>产出</th><th class="hp-act">操作</th></tr></thead><tbody>
    ${g.items.map(w => `<tr><td><code class="hp-cmd">/sf ${esc(w.id)}</code></td><td>${esc(w.title)}</td><td>${esc([].concat(w.inputs || []).join('、') || '—')}</td><td>${esc(w.output || '—')}</td><td class="hp-act"><button type="button" class="hp-copy" data-command="/sf ${esc(w.id)} &lt;编号&gt;">复制</button></td></tr>`).join('')}
    </tbody></table>`).join('') : '<div class="muted">暂无可用的工作流命令。连接规格仓并刷新后重试；若仍为空，请检查仓内 workflows 配置。</div>'}
    <div class="muted hp-hint">复制的内容形如 <code>/sf implement &lt;编号&gt;</code>，请按任务替换编号，或在「技能工作流」页选择已有目标生成指令。</div></section>`

  const faqs = [
    ['如何快速删除用例？','在用例树选中用例或用例组，焦点留在树节点时按 Delete 直接删除。菜单中的「删除」仍需确认；输入框内按 Delete 不会删除树节点。'],
    ['原来的「文档中心」「项目知识」去哪了？','两个页面已合并到对象所在页面：需求文档在「需求管理」中展开 AR 查看，项目文档（原项目知识，位于项目 spec/ 目录）在「项目管理」中展开项目查看，问题单文档在「问题单」页查看。列表搜索同时匹配文档标题与正文；对象详情页的「文档」卡片区列出全部核心文档与历史 / 自定义文档。'],
    ['master 为什么只读？','按设计只有 users/你的标识/ 开头的个人分支可写（core/git.mjs 中 writable = 分支属于本人且工作区干净）。master 是团队共享基线，所有写入接口都校验「只能写入本人分支」，因此 master 在本应用中天然只读。请在「版本仓库」页创建个人分支后再编辑。'],
    ['保存后为什么不自动推送？','保存只会自动提交到本地个人分支，推送是独立的手动操作：需要在「版本仓库」页点击「推送到远程仓库」，或点击顶栏「未推送」徽章确认后推送。这样可避免未经核对的改动直接进入远程，推送前建议先「同步并合并」。'],
    ['多人如何共用（局域网模式）？','默认仅监听 127.0.0.1，仅本机可用。确需局域网共用时，设置环境变量 SPECFLOW_HOST=0.0.0.0 启动；此模式必须同时设置 SPECFLOW_TOKEN，客户端访问时需在地址加 ?token=… 参数（服务端强制校验，未设置令牌会拒绝启动）。仅在可信网络使用。'],
    ['如何在内网离线安装到 OpenBitFun？','在「技能工作流」页展开「安装到 OpenBitFun」，方式选「离线 CMD」，复制生成的 Node.js 命令，在目标业务项目根目录用 Windows 命令提示符（CMD）执行。安装后请在新会话执行 /sf help。'],
    ['推送冲突怎么办？','先在「版本仓库」页执行「同步并合并」：它会拉取远程 master 并合并到当前个人分支。若合并产生冲突，工作区会进入「有改动」状态，请在本地用 Git 工具解决冲突并提交后刷新，再重新推送。本应用不会替你解决冲突，也不会强制推送。']
  ]
  const faq = `<section class="card hp-card"><h2>常见问题</h2>${faqs.map(f =>
    `<details class="hp-faq"><summary>${esc(f[0])}</summary><div class="muted hp-faq-body">${esc(f[1])}</div></details>`).join('')}</section>`

  el.innerHTML = `<div class="stack hp-root">${intro}${quick}
    <details class="card"><summary>单步命令（${singles.length}）与研发流程图</summary>
      ${diagram}<div class="hp-scroll">${manual}</div>
    </details>${faq}</div>`

  el.onclick = async e => {
    const btn = e.target.closest('.hp-copy')
    if (!btn) return
    try {
      await copy(btn.dataset.command)
      toast(`已复制 ${btn.dataset.command}${btn.dataset.command === '/sf help' ? '' : '，请替换编号后使用'}`)
    } catch (err) { toast(err.message) }
  }
}
