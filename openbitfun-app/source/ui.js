// SpecFlow 桥（可选的后台会话方式）：轮询 SpecFlow 桌面端 target=miniapp 的任务 → 创建 OpenBitFun 小应用 Agent 会话 → 回报状态。
// 默认的“主会话领取”不经过本应用（见 sf-desktop 技能的 tasks claim）。
// 小应用的 app.net.fetch 会拦截 127.0.0.1/内网地址（宿主 SSRF 过滤），因此默认经 app.shell.exec 调用 curl；net.fetch 可用时自动优先。
(() => {
  // 由 SpecFlow「安装小应用」写入的预置配置；手动导入时为空，在界面填写即可。
  const PRESET = /*SF_PRESET*/{"base":"","token":""}/*END*/;
  const DEFAULT_BASE = 'http://127.0.0.1:42731';
  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let cfg = { base: PRESET.base || DEFAULT_BASE, token: PRESET.token || '', mode: 'assistant', autoFocus: true, paused: false };
  let tasks = [];
  let transport = '';
  let online = false;
  let focused = '';
  const live = new Set();
  const norm = (s) => String(s || '').replace(/\/+$/, '');
  const short = (s, n) => (String(s || '').length > n ? String(s).slice(0, n) + '…' : String(s || ''));
  const fmt = (t) => { const d = new Date(t); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  const STATE = { pending: ['等待', ''], running: ['执行中', 'warn'], done: ['已完成', 'ok'], failed: ['失败', 'bad'] };

  async function load() {
    try { const c = await app.storage.get('cfg'); if (c && typeof c === 'object') cfg = { ...cfg, ...c }; } catch {}
    if (PRESET.token && !cfg.token) cfg.token = PRESET.token;
    if (PRESET.base && (!cfg.base || cfg.base === DEFAULT_BASE)) cfg.base = PRESET.base;
    try { const t = await app.storage.get('tasks'); if (Array.isArray(t)) tasks = t; } catch {}
    for (const t of tasks) if (t.state === 'running' && !live.has(t.id)) t.interrupted = true;
  }
  const saveCfg = () => app.storage.set('cfg', cfg).catch(() => {});
  const saveTasks = () => app.storage.set('tasks', tasks.slice(0, 40)).catch(() => {});

  // ── 传输层：优先 app.net.fetch，被宿主拦截回环地址时回退 curl ──
  async function viaNet(method, path, wait) {
    const r = await app.net.fetch(norm(cfg.base) + path, { method, headers: { 'X-SpecFlow-Token': cfg.token } });
    return { status: r.status, text: String(r.body || '') };
  }
  async function viaCurl(method, path, wait) {
    const args = ['curl', '-s', '--noproxy', '*', '-m', String((wait || 0) + 10), '-X', method, '-H', 'X-SpecFlow-Token: ' + cfg.token, '-w', '\n%{http_code}', norm(cfg.base) + path];
    let out;
    try { out = await app.shell.exec(args, { timeout: ((wait || 0) + 15) * 1000 }); } catch (e) {
      const m = String(e && e.message || e);
      throw new Error(/exit 7\b|Failed to connect|refused/i.test(m) ? '无法连接 SpecFlow（请确认桌面端已启动，地址正确）' : /exit 28\b|timed out/i.test(m) ? '请求超时' : /Command not in allowlist/i.test(m) ? '缺少 curl 权限：请在应用权限中允许 curl' : m);
    }
    const s = String(out && out.stdout || '');
    const i = s.lastIndexOf('\n');
    return { status: Number(s.slice(i + 1)) || 0, text: s.slice(0, i) };
  }
  async function http(method, path, wait) {
    if (!cfg.token) throw new Error('未配置令牌');
    if (!transport) await detect();
    const r = transport === 'net' ? await viaNet(method, path, wait) : await viaCurl(method, path, wait);
    let data = {};
    try { data = JSON.parse(r.text || '{}'); } catch {}
    if (r.status === 401) throw new Error('令牌无效，请从 SpecFlow「OpenBitFun 集成」页重新复制');
    if (r.status >= 400 || r.status === 0) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function detect() {
    const u = '/bridge/ping';
    try { const r = await viaNet('GET', u); if (r.status === 200 && /specflow-bridge/.test(r.text)) { transport = 'net'; return; } } catch {}
    transport = 'curl';
  }
  const report = (id, body) => {
    const q = new URLSearchParams({ id, ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined && v !== '')) }).toString();
    return http('GET', '/bridge/report?' + q).catch((e) => setErr('回报失败：' + e.message));
  };

  // ── 任务 → 会话 ──
  const safeId = (id) => String(id).replace(/[^\w-]/g, '').slice(0, 40) || String(Date.now());
  function buildPrompt(t, project) {
    const head = [`【SpecFlow 任务】${t.title || ''}`.trim()];
    if (t.code) head.push(`编号：${t.code}${t.project ? `（项目 ${t.project}）` : ''}`);
    if (t.workflow) head.push(`工作流：${t.workflow}`);
    head.push(`桌面端任务ID：${t.id}`);
    if (t.cwd) head.push(project ? `工作目录：${t.cwd}` : `项目目录：${t.cwd}（本会话工作区不是该目录，读写项目文件请一律使用该目录下的绝对路径）`);
    head.push('完成后如已安装 sf-desktop 技能，请按其说明更新需求状态、追加进度并回报任务结果。');
    return head.join('\n') + '\n\n' + t.prompt;
  }
  async function handle(t) {
    let rec = tasks.find((x) => x.id === t.id);
    if (rec && rec.sessionId) { await report(t.id, { state: rec.state === 'running' ? 'running' : rec.state, sessionId: rec.sessionId }); return; }
    rec = { id: t.id, title: t.title || t.workflow || '任务', code: t.code, workflow: t.workflow, cwd: t.cwd, state: 'running', at: Date.now(), message: '' };
    tasks.unshift(rec); live.add(t.id); render();
    const name = `[SpecFlow] ${[t.code, t.workflow].filter(Boolean).join(' ') || short(t.title, 30)}`;
    const display = short(t.title || name, 60);
    try {
      // 宿主已知限制：带 workspacePath 但无 sessionId 的 app.agent.run 会报 "workspace does not match this run"，
      // 因此不再使用项目会话；统一走官方文档写法：ensureSession({sessionName, appDataWorkspace}) → run({sessionId, appDataWorkspace})。
      // appDataWorkspace 用相对路径 tasks/<id>，创建与 run 两处保持一致。
      const dir = 'tasks/' + safeId(t.id);
      const prompt = buildPrompt(t, false);
      const msg = (e) => String(e && e.message || e);
      const errs = [];
      let r = null;
      // 路径一：ensureSession（不传 sessionId）创建 → run
      // 路径二（路径一任一步失败后）：createSession 显式新建 → run
      const paths = [['ensureSession', 'ensureSession'], ['createSession', 'createSession']];
      for (const [label, fn] of paths) {
        try {
          if (typeof app.agent[fn] !== 'function') throw new Error('宿主未提供 app.agent.' + fn);
          const s = await app.agent[fn]({ sessionName: name, appDataWorkspace: dir });
          if (!s || !s.sessionId) throw new Error(fn + ' 未返回 sessionId');
          r = await app.agent.run(prompt, { sessionId: s.sessionId, sessionName: name, displayText: display, appDataWorkspace: dir });
          if (!r || !r.sessionId) throw new Error('run 未返回 sessionId');
          if (errs.length) rec.message = '首选路径失败，已改用 ' + label + '：' + errs.join('；');
          break;
        } catch (e) { r = null; errs.push(label + ' 路径：' + msg(e)); }
      }
      if (!r) throw new Error(errs.join('；') + '（若仍失败请改用 SpecFlow 的“主会话领取”）');
      rec.appDataWorkspace = dir; rec.kind = '助理会话';
      rec.sessionId = r.sessionId; rec.turnId = r.turnId;
      await report(t.id, { state: 'running', sessionId: rec.sessionId, message: rec.kind + (rec.message ? '；' + rec.message : '') });
      if (cfg.autoFocus) focus(rec, true);
    } catch (e) {
      rec.state = 'failed'; rec.message = '创建会话失败：' + String(e && e.message || e); live.delete(t.id);
      await report(t.id, { state: 'failed', message: rec.message });
    }
    saveTasks(); render();
  }
  async function focus(rec, quiet) {
    if (!rec.sessionId) return;
    try {
      if (!live.has(rec.id) && rec.appDataWorkspace) {
        await app.agent.ensureSession({ sessionId: rec.sessionId, appDataWorkspace: rec.appDataWorkspace, sessionName: rec.title });
        live.add(rec.id);
      }
      if (focused && focused !== rec.sessionId) await app.chat.clearSession().catch(() => {});
      await app.chat.focusSession(rec.sessionId);
      focused = rec.sessionId;
    } catch (e) { if (!quiet) setErr('无法打开会话：' + String(e && e.message || e) + (rec.workspace ? '（项目会话在重启 OpenBitFun 后无法恢复）' : '')); }
  }

  // ── Agent 事件：回报完成/失败 ──
  function onAgentEvent(ev) {
    if (!ev || !ev.sessionId) return;
    const rec = tasks.find((t) => t.sessionId === ev.sessionId);
    if (!rec || (ev.turnId && rec.turnId && ev.turnId !== rec.turnId)) return;
    const src = String(ev.sourceEvent || '');
    if (src.endsWith('dialog-turn-completed')) {
      const ok = ev.success !== false;
      rec.state = ok ? 'done' : 'failed'; rec.message = ok ? '本轮执行完成' : '本轮执行未成功';
      report(rec.id, { state: rec.state, message: rec.message });
    } else if (src.endsWith('dialog-turn-failed') || src.endsWith('dialog-turn-cancelled')) {
      rec.state = 'failed'; rec.message = src.endsWith('cancelled') ? '已取消' : String(ev.error || ev.message || '执行失败').slice(0, 300);
      report(rec.id, { state: 'failed', message: rec.message });
    } else return;
    saveTasks(); render();
  }
  // 用户在气泡里输入的补充指令：转为同一会话的新一轮
  async function onUserMessage(payload) {
    const text = String(payload && payload.text || '').trim();
    if (!text) return;
    const rec = tasks.find((t) => t.sessionId === (payload.sessionId || focused));
    if (!rec) throw new Error('未找到对应任务会话，请先在“任务”列表中打开会话');
    const opts = { sessionId: rec.sessionId, displayText: String(payload.displayText || text), imageContexts: payload.imageContexts };
    if (rec.appDataWorkspace) opts.appDataWorkspace = rec.appDataWorkspace; else opts.workspacePath = rec.workspace;
    const r = await app.agent.run(text, opts);
    rec.turnId = r.turnId; rec.state = 'running'; rec.message = '用户已介入';
    report(rec.id, { state: 'running', message: rec.message });
    saveTasks(); render();
  }

  // ── 轮询 ──
  let polling = false;
  async function pollOnce(wait) {
    const r = await http('GET', `/bridge/poll?wait=${wait}&max=1`, wait);
    setOnline(true);
    for (const t of r.tasks || []) await handle(t);
    return (r.tasks || []).length;
  }
  async function loop() {
    if (polling) return; polling = true;
    for (;;) {
      if (cfg.paused || !cfg.token) { setOnline(false); await sleep(1500); continue; }
      const t0 = Date.now();
      try {
        const n = await pollOnce(15);
        if (!n && Date.now() - t0 < 800) await sleep(2500);
      } catch (e) { setOnline(false, e.message); await sleep(3000); }
    }
  }
  function setOnline(v, msg) { online = v; if (v) setErr(''); else if (msg) setErr(msg); renderHead(); }

  // ── 界面 ──
  function setErr(m) { const e = $('err'); e.textContent = m || ''; e.hidden = !m; }
  function renderHead() {
    const c = $('conn');
    c.textContent = cfg.paused ? '已暂停' : !cfg.token ? '未配置' : online ? '已连接' : '未连接';
    c.className = 'sf-pill ' + (cfg.paused ? 'warn' : online ? 'ok' : 'bad');
    $('transport').textContent = transport === 'net' ? 'net.fetch' : transport ? 'curl' : '';
    $('pause').textContent = cfg.paused ? '恢复接收' : '暂停接收';
  }
  function render() {
    renderHead();
    const ul = $('list'); ul.textContent = '';
    $('empty').hidden = tasks.length > 0;
    for (const t of tasks.slice(0, 30)) {
      const li = document.createElement('li'); li.className = 'sf-item';
      const [label, cls] = STATE[t.state] || [t.state, ''];
      const head = document.createElement('div');
      const b = document.createElement('b'); b.textContent = t.title;
      const pill = document.createElement('span'); pill.className = 'sf-pill ' + cls; pill.textContent = t.interrupted && t.state === 'running' ? '已中断' : label; pill.style.marginLeft = '8px';
      head.append(b, pill);
      const meta = document.createElement('div'); meta.className = 'sf-meta';
      meta.textContent = [fmt(t.at), t.kind, t.code, t.sessionId ? '会话 ' + short(t.sessionId, 12) : ''].filter(Boolean).join(' · ');
      const btns = document.createElement('div'); btns.className = 'sf-btns';
      const open = document.createElement('button'); open.textContent = '打开会话'; open.disabled = !t.sessionId;
      open.onclick = () => { setErr(''); focus(t); };
      btns.append(open);
      li.append(head, btns, meta);
      if (t.message) { const m = document.createElement('div'); m.className = 'sf-msg'; m.textContent = t.message; li.append(m); }
      ul.append(li);
    }
  }
  function bind() {
    $('cfgBtn').onclick = () => { const c = $('cfg'); c.hidden = !c.hidden; };
    $('pause').onclick = () => { cfg.paused = !cfg.paused; saveCfg(); render(); };
    $('pull').onclick = async () => { setErr(''); try { const n = await pollOnce(0); if (!n) setErr('暂无新任务'); } catch (e) { setOnline(false, e.message); } };
    $('save').onclick = async () => {
      cfg.base = norm($('base').value.trim()) || DEFAULT_BASE; cfg.token = $('token').value.trim();
      cfg.autoFocus = $('autoFocus').checked; transport = '';
      await saveCfg(); $('cfgMsg').textContent = '已保存'; render();
    };
    $('ping').onclick = async () => {
      cfg.base = norm($('base').value.trim()) || DEFAULT_BASE; cfg.token = $('token').value.trim(); transport = '';
      $('cfgMsg').textContent = '测试中…';
      try { await http('GET', '/bridge/ping'); $('cfgMsg').textContent = '连接成功（' + (transport === 'net' ? 'net.fetch' : 'curl') + '）'; setOnline(true); } catch (e) { $('cfgMsg').textContent = '失败：' + e.message; }
    };
  }
  async function init() {
    await load(); bind(); render();
    $('base').value = cfg.base; $('token').value = cfg.token; $('autoFocus').checked = cfg.autoFocus;
    if (!cfg.token) $('cfg').hidden = false;
    try { app.agent.onEvent(onAgentEvent); } catch {}
    try { await app.chat.claimComposer({ composer: { placeholder: '向当前 SpecFlow 任务会话补充指令…' }, welcome: { title: 'SpecFlow 任务会话', description: '在“任务”列表点“打开会话”，即可在此观察 Agent 执行并随时输入补充指令。', suggestions: [] } }); app.chat.onUserMessage(onUserMessage); } catch {}
    loop();
  }
  init();
})();
