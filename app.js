/* ============================================================
   CTDP · RSIP 作战台
   第一代：链式时延协议（神圣座位 / 下必为例 / 线性时延）
   第二代：递归稳态迭代协议（国策树 / 递归熄灭 / 内化进度）
   数据：localStorage + GitHub 私有仓库自动同步
   ============================================================ */
'use strict';

/* ───────── 工具 ───────── */
const $ = s => document.querySelector(s);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const nowISO = () => new Date().toISOString();

const LS_STATE = 'ctdp-state-v1';
const LS_SYNC = 'ctdp-sync-v1';
const DATA_REPO = { owner: 'Zulmett4', repo: 'ctdp-data', path: 'data.json' };
const HABIT_DAYS = 66; // 内化进度参考：习惯形成平均约66天

function dayStr(d = new Date()) {
  const off = (state?.settings?.dayStartHour ?? 4);
  const t = new Date(d.getTime() - off * 3600e3);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}
function addDays(ds, n) {
  const [y, m, d] = ds.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
}
function fmtClock(ms) {
  if (ms < 0) ms = 0;
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
}
function fmtDateCN(ds) {
  const [y, m, d] = ds.split('-').map(Number);
  const wk = '日一二三四五六'[new Date(y, m - 1, d).getDay()];
  return `${m}月${d}日 周${wk}`;
}
function b64enc(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
}
function b64dec(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

/* ───────── 状态 ───────── */
function defaultState() {
  return {
    version: 1, updatedAt: nowISO(),
    settings: { focusMin: 60, reserveMin: 15, scoutMin: 5, dayStartHour: 4 },
    ctdp: {
      chains: [], // {id,name,kind:'elite'|'normal',signal,task,minutes,nodes:[{n,date,minutes,kind}],precedents:[{id,text,date}],runs:[{nodes,minutes,endedAt}],best}
      aux: { nodes: [], precedents: [], best: 0 },
      session: null, // {chainId,startTs,minutes,kind:'focus'|'scout',task,doneNotified}
      reserve: null, // {startTs,deadlineTs,expired}
    },
    rsip: {
      policies: [], // {id,name,rule,type:'passive'|'semi'|'active',trigger,upgradeable,upgrades,lastUpgradeDate,totalDays,createdAt}
      tree: [],     // {id,kind:'policy'|'group',refId,parentId,addedDate,litDays,darkMembers:[]}
      groups: [],   // {id,name,tolerance,memberIds:[]}
      freeze: null, // {reason,createdDate,untilDate,policyIds:[]}
      days: {},     // date -> {settled,results,added,wins:[{text,size}],collapsed:[]}
      collapses: [],// {date,names:[],count}
    },
  };
}
let state;
try {
  const raw = localStorage.getItem(LS_STATE);
  state = raw ? JSON.parse(raw) : defaultState();
  if (!state.ctdp || !state.rsip) state = defaultState();
} catch { state = defaultState(); }

function saveLocal() { localStorage.setItem(LS_STATE, JSON.stringify(state)); }
function touch() {
  state.updatedAt = nowISO();
  saveLocal(); render(); queuePush();
}

/* ───────── GitHub 同步 ───────── */
let syncCfg = { pat: '', sha: null, last: null };
try { syncCfg = Object.assign(syncCfg, JSON.parse(localStorage.getItem(LS_SYNC) || '{}')); } catch {}
let syncStatus = syncCfg.pat ? 'busy' : 'off';
let pushTimer = null, pushing = false, pendingPush = false, retryTimer = null;

function saveSyncCfg() { localStorage.setItem(LS_SYNC, JSON.stringify(syncCfg)); }
function setSyncStatus(s, text) {
  syncStatus = s;
  const dot = $('#sync-dot');
  dot.className = s;
  $('#sync-text').textContent = text ?? ({ ok: '已同步', busy: '同步中…', err: '同步失败', off: '未配置同步' }[s]);
}
async function gh(path, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    return await fetch('https://api.github.com' + path, {
      ...opts,
      signal: ctrl.signal,
      headers: {
        'Authorization': 'Bearer ' + syncCfg.pat,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
    });
  } finally { clearTimeout(timer); }
}
function scheduleRetry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { if (navigator.onLine && syncCfg.pat) pullRemote(true); }, 8000);
}
async function pullRemote(silent = true) {
  if (!syncCfg.pat) return;
  setSyncStatus('busy');
  try {
    const r = await gh(`/repos/${DATA_REPO.owner}/${DATA_REPO.repo}/contents/${DATA_REPO.path}?t=${Date.now()}`);
    if (r.status === 404) { syncCfg.sha = null; saveSyncCfg(); await pushRemote(); return; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    syncCfg.sha = j.sha;
    const remote = JSON.parse(b64dec(j.content));
    if (!remote.ctdp || !remote.rsip) throw new Error('数据格式异常');
    if ((remote.updatedAt || '') > (state.updatedAt || '')) {
      state = remote; saveLocal(); render();
      if (!silent) toast('已拉取云端最新数据');
    } else if ((state.updatedAt || '') > (remote.updatedAt || '')) {
      await pushRemote(); return;
    }
    syncCfg.last = nowISO(); saveSyncCfg();
    setSyncStatus('ok');
  } catch (e) {
    setSyncStatus('err', '同步失败');
    if (!silent) toast('拉取失败：' + e.message);
    scheduleRetry();
  }
}
async function pushRemote() {
  if (!syncCfg.pat) return;
  if (pushing) { pendingPush = true; return; }
  pushing = true; setSyncStatus('busy');
  try {
    const body = {
      message: 'sync ' + state.updatedAt,
      content: b64enc(JSON.stringify(state)),
      ...(syncCfg.sha ? { sha: syncCfg.sha } : {}),
    };
    let r = await gh(`/repos/${DATA_REPO.owner}/${DATA_REPO.repo}/contents/${DATA_REPO.path}`, { method: 'PUT', body: JSON.stringify(body) });
    if (r.status === 409 || r.status === 422) {
      // sha 冲突：先拉取合并（时间戳新者胜），再重试一次
      const g = await gh(`/repos/${DATA_REPO.owner}/${DATA_REPO.repo}/contents/${DATA_REPO.path}?t=${Date.now()}`);
      if (g.ok) {
        const j = await g.json(); syncCfg.sha = j.sha;
        const remote = JSON.parse(b64dec(j.content));
        if ((remote.updatedAt || '') > (state.updatedAt || '')) { state = remote; saveLocal(); render(); }
        body.sha = syncCfg.sha; body.content = b64enc(JSON.stringify(state)); body.message = 'sync ' + state.updatedAt;
        r = await gh(`/repos/${DATA_REPO.owner}/${DATA_REPO.repo}/contents/${DATA_REPO.path}`, { method: 'PUT', body: JSON.stringify(body) });
      }
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    syncCfg.sha = j.content.sha; syncCfg.last = nowISO(); saveSyncCfg();
    setSyncStatus('ok');
  } catch (e) {
    setSyncStatus('err', '同步失败');
    scheduleRetry();
  } finally {
    pushing = false;
    if (pendingPush) { pendingPush = false; queuePush(); }
  }
}
function queuePush() {
  if (!syncCfg.pat) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushRemote, 2500);
}

/* ───────── 提示音 / 通知 ───────── */
let audioCtx = null;
function beep(times = 3) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.connect(g); g.connect(audioCtx.destination);
      o.frequency.value = 880; o.type = 'sine';
      const t = audioCtx.currentTime + i * 0.45;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.start(t); o.stop(t + 0.4);
    }
  } catch {}
}
function notify(title, body) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: 'icon-192.png' });
  } catch {}
}

/* ───────── CTDP 逻辑 ───────── */
const chainById = id => state.ctdp.chains.find(c => c.id === id);
function eliteChain() { return state.ctdp.chains.find(c => c.kind === 'elite'); }

function startSession(chainId, kind = 'focus') {
  const c = chainById(chainId);
  if (!c) return;
  if (state.ctdp.session) { toast('已有进行中的专注任务'); return; }
  const minutes = kind === 'scout' ? state.settings.scoutMin : (c.minutes || state.settings.focusMin);
  // 预约链履约：预约期间启动主任务 → 辅助链 +1
  if (state.ctdp.reserve && !state.ctdp.reserve.expired) {
    state.ctdp.aux.nodes.push({ n: state.ctdp.aux.nodes.length + 1, date: dayStr() });
    state.ctdp.reserve = null;
    toast('预约已履约，辅助链 +1');
  }
  state.ctdp.session = { chainId, startTs: Date.now(), minutes, kind, task: c.task || '', branch: kind === 'scout' ? '侦查' : '突击', doneNotified: false };
  closeModal(); switchTab('focus'); touch();
}
function completeSession() {
  const s = state.ctdp.session;
  if (!s) return;
  if (s.kind === 'scout') { state.ctdp.session = null; toast('侦查结束，不影响链长'); touch(); return; }
  const c = chainById(s.chainId);
  const elapsed = Date.now() - s.startTs;
  if (elapsed < s.minutes * 60e3) { focusRuling(); return; }
  if (c) {
    c.nodes.push({ n: c.nodes.length + 1, date: dayStr(), minutes: s.minutes, kind: s.kind, branch: s.branch || '突击' });
    c.best = Math.max(c.best || 0, c.nodes.length);
  }
  state.ctdp.session = null;
  beep(2); notify('专注完成', `#${c ? c.nodes.length : '?'} 已铭刻入链`);
  toast(`✓ 节点 #${c ? c.nodes.length : '?'} 记录成功`);
  touch();
}
function extendScout() {
  const s = state.ctdp.session;
  if (!s || s.kind !== 'scout') return;
  const c = chainById(s.chainId);
  s.kind = 'focus'; s.minutes = c?.minutes || state.settings.focusMin;
  toast('侦查任务已延长为完整专注'); touch();
}
function abandonScout() {
  const s = state.ctdp.session;
  if (!s || s.kind !== 'scout') return;
  state.ctdp.session = null;
  toast('侦查任务放弃，不影响任务链'); touch();
}
function breakChain(c) {
  if (c.nodes.length) {
    c.runs = c.runs || [];
    c.runs.push({ nodes: c.nodes.length, minutes: c.nodes.reduce((a, n) => a + (n.minutes || 0), 0), endedAt: dayStr() });
  }
  c.best = Math.max(c.best || 0, c.nodes.length);
  c.nodes = [];
}
function focusRuling() {
  const s = state.ctdp.session;
  if (!s) return;
  const c = chainById(s.chainId);
  openModal(`
    <h2>下必为例 · 违规判定</h2>
    <div class="m-sub">链上已有 <b style="color:var(--gold)">#${c?.nodes.length || 0}</b> 个节点。程序已锁死：只能二选一，没有取消、没有跳过、没有"下不为例"。</div>
    <button class="choice danger" data-action="rule-break"><b>Ⅰ · 判定链断裂</b><span>清空全部 ${c?.nodes.length || 0} 个节点纪录，承认约束力归零，下次从 #1 重新开始。${c?.kind === 'elite' ? '（精锐链断裂后将自动触发储君继承）' : ''}</span></button>
    <button class="choice warn" data-action="rule-allow"><b>Ⅱ · 判定永久允许</b><span>本次行为放行，专注继续。但从此以后，该行为在这条链的整个生命周期中永久允许，不得再视作违规。</span></button>
  `, true);
}
function ruleBreak() {
  const s = state.ctdp.session;
  const c = s && chainById(s.chainId);
  state.ctdp.session = null;
  if (c) {
    const wasElite = c.kind === 'elite';
    breakChain(c);
    touch();
    if (wasElite) { proposeHeir(c); return; }
  }
  closeModal(); toast('链已断裂，从 #1 重新开始'); touch();
}
function proposeHeir(brokenElite) {
  const heirs = state.ctdp.chains.filter(c => c.kind === 'normal' && c.nodes.length > 0)
    .sort((a, b) => b.nodes.length - a.nodes.length);
  if (!heirs.length) { closeModal(); toast('链已断裂。暂无可继承的普通链'); return; }
  const h = heirs[0];
  h.kind = 'elite'; brokenElite.kind = 'normal';
  touch();
  openModal(`
    <h2>储君继承制 · 已自动生效</h2>
    <div class="m-sub">精锐链「${esc(brokenElite.name)}」已崩塌。最长的普通链自动继承大位，规避破罐破摔。</div>
    <div class="notice">「${esc(h.name)}」（#${h.nodes.length}）已晋升为新精锐链，原精锐链降为普通链，链条纪录完整保留。</div>
    <button class="btn primary block" data-action="close-modal">接受继承</button>
  `, true);
}
function ruleAllowForm() {
  openModal(`
    <h2>立判例 · 永久允许</h2>
    <div class="m-sub">写下本次放行的行为。此后这条链上，该行为永久合法——未来的你必须援引此判例。</div>
    <div class="field"><label>判例内容（具体、可援引）</label><textarea id="prec-text" placeholder="例：中途接家人电话不超过2分钟"></textarea></div>
    <button class="btn primary block" data-action="rule-allow-confirm">立此为判例，继续专注</button>
    <button class="btn ghost block" data-action="focus-ruling" style="margin-top:8px">返回二选一</button>
  `, true);
}
function ruleAllowConfirm() {
  const text = $('#prec-text').value.trim();
  if (!text) { toast('判例内容不能为空'); return; }
  const s = state.ctdp.session;
  const c = s && chainById(s.chainId);
  if (c) c.precedents.push({ id: uid(), text, date: dayStr() });
  closeModal(); toast('判例已立：该行为永久允许'); touch();
}
function triggerReserve() {
  if (state.ctdp.reserve) { toast('预约已在进行中'); return; }
  if (state.ctdp.session) { toast('已在专注中，无需预约'); return; }
  const min = state.settings.reserveMin;
  state.ctdp.reserve = { startTs: Date.now(), deadlineTs: Date.now() + min * 60e3, expired: false };
  beep(1); toast(`预约信号已触发：${min} 分钟内必须坐上神圣座位`);
  switchTab('focus'); touch();
}
function reserveRuling() {
  const aux = state.ctdp.aux;
  openModal(`
    <h2>预约链违规 · 下必为例</h2>
    <div class="m-sub">${state.settings.reserveMin} 分钟已到，你尚未启动主任务。辅助链现有 <b style="color:var(--blue)">#${aux.nodes.length}</b>。二选一：</div>
    <button class="choice danger" data-action="reserve-break"><b>Ⅰ · 预约链断裂</b><span>清空全部 ${aux.nodes.length} 个预约纪录，下次从 #1 重新开始。</span></button>
    <button class="choice warn" data-action="reserve-allow"><b>Ⅱ · 判定永久允许</b><span>本次超时放行，但预约链从此对该情况永久失去约束力。</span></button>
  `, true);
}
function reserveBreak() {
  const aux = state.ctdp.aux;
  aux.best = Math.max(aux.best || 0, aux.nodes.length);
  aux.nodes = [];
  state.ctdp.reserve = null;
  closeModal(); toast('预约链已断裂'); touch();
}
function reserveAllowForm() {
  openModal(`
    <h2>立判例 · 预约链</h2>
    <div class="m-sub">写下本次放行的情况，此后预约链对该情况永久失效。</div>
    <div class="field"><label>判例内容</label><textarea id="prec-text" placeholder="例：预约到期时正在室外，允许延后"></textarea></div>
    <button class="btn primary block" data-action="reserve-allow-confirm">立此为判例</button>
    <button class="btn ghost block" data-action="reserve-ruling" style="margin-top:8px">返回二选一</button>
  `, true);
}
function reserveAllowConfirm() {
  const text = $('#prec-text').value.trim();
  if (!text) { toast('判例内容不能为空'); return; }
  state.ctdp.aux.precedents.push({ id: uid(), text, date: dayStr() });
  state.ctdp.reserve = null;
  closeModal(); toast('判例已立'); touch();
}
function precedentLib() {
  const secs = [];
  const list = ps => `<div class="card"><ul class="precedent-list" style="border:none;padding:0;margin:0">${ps.map(p => `<li>${esc(p.text)}<span style="color:var(--faint)">（${p.date}）</span></li>`).join('')}</ul></div>`;
  for (const c of state.ctdp.chains) {
    if (c.precedents.length) secs.push(`<div class="sec-title">${esc(c.name)} <span class="tag ${c.kind}">${c.kind === 'elite' ? '精锐' : '普通'}</span></div>${list(c.precedents)}`);
  }
  if (state.ctdp.aux.precedents.length) secs.push(`<div class="sec-title">预约链（辅助）</div>${list(state.ctdp.aux.precedents)}`);
  openModal(`
    <h2>判例库 · 永久法典</h2>
    <div class="m-sub">所有经「下必为例」立下的判例，按锚点归档。一经立下永久有效，不可撤销、不可反悔——未来的你必须援引此判例。</div>
    ${secs.join('') || '<div class="empty">尚无判例。每一次放行都会在此铭刻。</div>'}
    <button class="btn block" data-action="close-modal" style="margin-top:10px">关闭</button>
  `);
}
function chainForm(id) {
  const c = id ? chainById(id) : null;
  openModal(`
    <h2>${c ? '编辑专注链' : '新建专注链'}</h2>
    <div class="m-sub">神圣座位可以是任何标志：一顶帽子、一支笔、一条发给特定小号的消息。</div>
    <div class="field"><label>链名称</label><input id="cf-name" value="${esc(c?.name || '')}" placeholder="例：数学精锐链 / 碎片普通链"></div>
    <div class="field"><label>等级</label><select id="cf-kind">
      <option value="normal" ${c?.kind !== 'elite' ? 'selected' : ''}>普通链（任何状态可执行）</option>
      <option value="elite" ${c?.kind === 'elite' ? 'selected' : ''}>精锐链（仅状态最佳时启用，全局限一条）</option>
    </select></div>
    <div class="field"><label>神圣座位信号（触发动作）</label><input id="cf-signal" value="${esc(c?.signal || '')}" placeholder="例：深呼吸三次后戴上蓝色帽子"></div>
    <div class="field"><label>专注任务描述</label><input id="cf-task" value="${esc(c?.task || '')}" placeholder="例：数学圆锥曲线专题刷题"></div>
    <div class="field"><label>单次时长（分钟）</label><input id="cf-min" type="number" min="5" max="240" value="${c?.minutes || state.settings.focusMin}"></div>
    <button class="btn primary block" data-action="chain-save" data-id="${c?.id || ''}">${c ? '保存' : '创建'}</button>
    ${c ? `<button class="btn red block" data-action="chain-delete" data-id="${c.id}" style="margin-top:8px">删除此链（判例与纪录一并删除）</button>` : ''}
  `);
}
function chainSave(id) {
  const name = $('#cf-name').value.trim();
  if (!name) { toast('请填写链名称'); return; }
  const kind = $('#cf-kind').value;
  const data = {
    name, kind,
    signal: $('#cf-signal').value.trim(),
    task: $('#cf-task').value.trim(),
    minutes: Math.max(5, parseInt($('#cf-min').value) || 60),
  };
  if (kind === 'elite') {
    const other = state.ctdp.chains.find(c => c.kind === 'elite' && c.id !== id);
    if (other) other.kind = 'normal';
  }
  if (id) Object.assign(chainById(id), data);
  else state.ctdp.chains.push({ id: uid(), ...data, nodes: [], precedents: [], runs: [], best: 0, formation: null });
  closeModal(); touch();
}

/* ───────── 三三制编制 ───────── */
const LEVEL_NAME = { 2: '任务组', 3: '任务群', 4: '纵队', 5: '集群' };
const LEVEL_MARK = { 2: '##', 3: '###', 4: '####', 5: '#####' };
const BRANCHES = ['突击', '侦查', '指挥', '特勤', '工程', '炊事'];
function formationLeaves(n) { return n.level === 2 ? [n] : n.children.flatMap(formationLeaves); }
/* 进度纯由已完成专注单元数推导：从左到右依次填满 ## 组，逐级向上汇总；链断裂节点清零 → 编制进度自动归零 */
function calcFormation(root, unitCount) {
  const leaves = formationLeaves(root);
  const info = {}; let idx = 0;
  for (const leaf of leaves) {
    const done = Math.max(0, Math.min(leaf.need, unitCount - idx));
    idx += leaf.need;
    info[leaf.id] = { done, total: leaf.need, complete: done >= leaf.need };
  }
  (function roll(n) {
    if (n.level === 2) return info[n.id];
    const kids = n.children.map(roll);
    const done = kids.filter(k => k.complete).length;
    return info[n.id] = { done, total: n.children.length, complete: done >= n.children.length };
  })(root);
  const current = leaves.find(l => !info[l.id].complete) || null;
  return { info, current };
}
function buildFormation(level, name, topNeed) {
  const mk = (lv, idx) => {
    const need = lv === level ? topNeed : 3;
    const n = { id: uid(), level: lv, name: lv === level ? name : `${LEVEL_NAME[lv]} ${idx}`, need, children: [] };
    if (lv > 2) n.children = Array.from({ length: need }, (_, i) => mk(lv - 1, i + 1));
    return n;
  };
  return mk(level, 1);
}
function renderFormation(n, info, current) {
  const st = info[n.id];
  const isCur = current && n.id === current.id;
  const kids = n.level > 2 ? n.children.map(k => renderFormation(k, info, current)).join('') : '';
  return `<div class="fm ${st.complete ? 'done' : ''} ${isCur ? 'cur' : ''}">
    <div class="fm-head"><span class="fm-mark">${LEVEL_MARK[n.level]}</span><span class="fm-name">${esc(n.name)}</span><span class="fm-count num">${st.done}/${st.total}${st.complete ? ' ✓' : ''}</span></div>
    ${n.level === 2 ? `<div class="fm-bar"><i style="width:${st.done / st.total * 100}%"></i></div>` : ''}
    ${kids}
  </div>`;
}
function formationForm(chainId) {
  const c = chainById(chainId);
  if (!c) return;
  if (!c.formation) {
    openModal(`
      <h2>三三制 · 建立编制</h2>
      <div class="m-sub">像军事指挥序列一样组织任务链：3个#单元=1个##任务组，3个任务组=1个###任务群，3个任务群=1个####纵队，2-3个纵队=1个#####集群。每完成一次专注，自动从左到右填充编制。</div>
      <div class="field"><label>顶层编制</label><select id="fm-level">
        <option value="2">## 任务组（3小时级）</option>
        <option value="3" selected>### 任务群（日级）</option>
        <option value="4">#### 纵队（三日级）</option>
        <option value="5">##### 集群（周级）</option>
      </select></div>
      <div class="field"><label>编制名称</label><input id="fm-name" placeholder="例：数学一轮复习战役"></div>
      <div class="field"><label>顶层辖数（2-3）</label><input id="fm-need" type="number" min="2" max="3" value="3"></div>
      <button class="btn primary block" data-action="formation-create" data-id="${c.id}">建立编制</button>
    `);
  } else {
    const rows = [];
    (function walk(n, depth) {
      rows.push(`<div class="fm-edit" style="padding-left:${depth * 14}px">
        <span class="fm-mark">${LEVEL_MARK[n.level]}</span>
        <input data-fname="${n.id}" value="${esc(n.name)}">
        <input data-fneed="${n.id}" type="number" min="2" max="6" value="${n.need}" title="${n.level === 2 ? '单元数' : '下辖数'}">
      </div>`);
      n.children.forEach(k => walk(k, depth + 1));
    })(c.formation, 0);
    openModal(`
      <h2>编辑编制</h2>
      <div class="m-sub">修改名称或辖数（##级=单元数，上级=下辖数）。进度由已完成专注数自动推导；链断裂则编制进度归零。</div>
      ${rows.join('')}
      <button class="btn primary block" data-action="formation-save" data-id="${c.id}" style="margin-top:10px">保存编制</button>
      <button class="btn red block" data-action="formation-delete" data-id="${c.id}" style="margin-top:8px">解散编制（不影响链纪录）</button>
    `);
  }
}
function formationCreate(chainId) {
  const c = chainById(chainId);
  if (!c) return;
  const name = $('#fm-name').value.trim() || '未命名战役';
  const level = parseInt($('#fm-level').value);
  const need = Math.min(3, Math.max(2, parseInt($('#fm-need').value) || 3));
  c.formation = buildFormation(level, name, need);
  closeModal(); toast('编制已建立'); touch();
}
function formationSave(chainId) {
  const c = chainById(chainId);
  if (!c?.formation) return;
  (function walk(n) {
    const nameEl = document.querySelector(`[data-fname="${n.id}"]`);
    const needEl = document.querySelector(`[data-fneed="${n.id}"]`);
    if (nameEl) n.name = nameEl.value.trim() || n.name;
    if (needEl) {
      const need = Math.min(6, Math.max(2, parseInt(needEl.value) || n.need));
      if (n.level > 2) {
        while (n.children.length < need) n.children.push(buildFormation(n.level - 1, `${LEVEL_NAME[n.level - 1]} ${n.children.length + 1}`, 3));
        n.children.length = need;
      }
      n.need = need;
    }
    n.children.forEach(walk);
  })(c.formation);
  closeModal(); toast('编制已保存'); touch();
}

/* ───────── RSIP 逻辑 ───────── */
const policyById = id => state.rsip.policies.find(p => p.id === id);
const groupById = id => state.rsip.groups.find(g => g.id === id);
const nodeById = id => state.rsip.tree.find(n => n.id === id);
const nodeOfPolicy = pid => state.rsip.tree.find(n => n.kind === 'policy' && n.refId === pid);
const inTree = pid => !!nodeOfPolicy(pid) || state.rsip.tree.some(n => n.kind === 'group' && groupById(n.refId)?.memberIds.includes(pid));
const childrenOf = nodeId => state.rsip.tree.filter(n => n.parentId === nodeId);

function subtreeIds(nodeId) {
  const out = [nodeId];
  for (const ch of childrenOf(nodeId)) out.push(...subtreeIds(ch.id));
  return out;
}
function nodeLabel(n) {
  return n.kind === 'group' ? (groupById(n.refId)?.name || '国策组') : (policyById(n.refId)?.name || '国策');
}
function extinguishNode(nodeId, date, logNames = []) {
  const ids = subtreeIds(nodeId);
  for (const id of ids) {
    const n = nodeById(id);
    if (n) logNames.push(nodeLabel(n));
  }
  state.rsip.tree = state.rsip.tree.filter(n => !ids.includes(n.id));
}
function isFrozen(pid, date) {
  const f = state.rsip.freeze;
  return !!(f && f.createdDate <= date && date < f.untilDate && f.policyIds.includes(pid));
}
function groupLitCount(n) {
  const g = groupById(n.refId);
  if (!g) return 0;
  return g.memberIds.length - (n.darkMembers || []).length;
}
function groupAlive(n) {
  const g = groupById(n.refId);
  if (!g) return false;
  return groupLitCount(n) >= Math.max(1, g.memberIds.length - g.tolerance);
}

/* 待结算日：从最早入树日到今天，所有未结算且有可结算单元的日期 */
function pendingDays() {
  const t = state.rsip.tree;
  if (!t.length) return [];
  let min = t.reduce((a, n) => n.addedDate < a ? n.addedDate : a, t[0].addedDate);
  const today = dayStr();
  const out = [];
  for (let d = min; d <= today && out.length < 60; d = addDays(d, 1)) {
    if (!state.rsip.days[d]?.settled && settleableUnits(d).length) out.push(d);
  }
  return out;
}
/* 某日可结算单元 */
function settleableUnits(date) {
  const units = [];
  for (const n of state.rsip.tree) {
    if (n.addedDate > date) continue;
    if (n.kind === 'policy') {
      const p = policyById(n.refId);
      if (p) units.push({ pid: p.id, nodeId: n.id, name: p.name, rule: p.rule, frozen: isFrozen(p.id, date), dark: false, groupId: null });
    } else {
      const g = groupById(n.refId);
      if (!g) continue;
      for (const pid of g.memberIds) {
        const p = policyById(pid);
        if (!p) continue;
        units.push({ pid, nodeId: n.id, name: p.name, rule: p.rule, frozen: isFrozen(pid, date), dark: (n.darkMembers || []).includes(pid), groupId: g.id, groupName: g.name });
      }
    }
  }
  return units;
}
function applySettlement(date, results) {
  const collapsedNames = [];
  const groupFail = new Map(); // nodeId -> failed pids
  // 1. 独立国策失败 → 递归熄灭
  for (const u of settleableUnits(date)) {
    if (u.frozen) continue;
    const r = results[u.pid];
    if (u.groupId) {
      if (r === 'fail') {
        if (!groupFail.has(u.nodeId)) groupFail.set(u.nodeId, []);
        groupFail.get(u.nodeId).push(u.pid);
      }
    } else if (r === 'fail') {
      extinguishNode(u.nodeId, date, collapsedNames);
    }
  }
  // 2. 国策组成员结算
  for (const [nodeId, fails] of groupFail) {
    const n = nodeById(nodeId);
    if (!n) continue;
    n.darkMembers = [...new Set([...(n.darkMembers || []), ...fails])];
  }
  // 组成员成功 → 复燃 + 内化
  for (const u of settleableUnits(date)) {
    if (u.frozen || !u.groupId) continue;
    const n = nodeById(u.nodeId);
    if (!n) continue;
    const r = results[u.pid];
    const p = policyById(u.pid);
    if (r === 'ok') {
      n.darkMembers = (n.darkMembers || []).filter(x => x !== u.pid);
      if (p) p.totalDays = (p.totalDays || 0) + 1;
    }
  }
  // 3. 国策组跌破容错线 → 整组递归熄灭
  for (const [nodeId] of groupFail) {
    const n = nodeById(nodeId);
    if (n && !groupAlive(n)) extinguishNode(nodeId, date, collapsedNames);
  }
  // 4. 成功国策 litDays / totalDays
  for (const u of settleableUnits(date)) {
    if (u.frozen || u.groupId) continue;
    if (results[u.pid] === 'ok') {
      const n = nodeById(u.nodeId), p = policyById(u.pid);
      if (n) n.litDays = (n.litDays || 0) + 1;
      if (p) p.totalDays = (p.totalDays || 0) + 1;
    }
  }
  for (const n of state.rsip.tree) {
    if (n.kind === 'group' && n.addedDate <= date && groupAlive(n)) n.litDays = (n.litDays || 0) + 1;
  }
  // 5. 记录
  const day = state.rsip.days[date] || (state.rsip.days[date] = {});
  day.settled = true; day.results = results; day.collapsed = collapsedNames;
  if (collapsedNames.length) {
    state.rsip.collapses.push({ date, names: collapsedNames, count: collapsedNames.length });
  }
  // 6. 水密隔舱到期结算完成 → 解冻
  if (state.rsip.freeze && date >= state.rsip.freeze.untilDate) state.rsip.freeze = null;
  touch();
  if (collapsedNames.length) {
    openModal(`
      <h2 style="color:var(--red)">递归崩塌 · 判决生效</h2>
      <div class="m-sub">本次崩塌共导致 <b style="color:var(--red)">${collapsedNames.length}</b> 个国策失效，已全部退回国策库。判决不可妥协、不可跳过。</div>
      <div class="notice red">${collapsedNames.map(esc).join(' → ')}</div>
      <div class="muted small" style="margin-bottom:12px">崩塌是最高效的调试器。内化进度（累计达标天数）永不丢失，未来可重新入树。</div>
      <button class="btn primary block" data-action="close-modal">确认判决</button>
    `, true);
  } else toast('✓ 结算完成，全员存活');
}

function todayAdded() { return state.rsip.days[dayStr()]?.added || null; }
function addToTree(kind, refId, parentId) {
  if (todayAdded()) { toast('今日已添加过国策——每天最多添加一个'); return false; }
  const node = { id: uid(), kind, refId, parentId: parentId || null, addedDate: dayStr(), litDays: 0, darkMembers: [] };
  state.rsip.tree.push(node);
  const day = state.rsip.days[dayStr()] || (state.rsip.days[dayStr()] = {});
  day.added = refId;
  closeModal(); toast('已加入国策树'); touch();
  return true;
}
function policyForm(id) {
  const p = id ? policyById(id) : null;
  openModal(`
    <h2>${p ? '编辑国策' : '设计新国策'}</h2>
    <div class="m-sub">好国策 = 具体动作 + 明确触发 + 低维护成本。优先"被动/半被动"，避免空泛指标。</div>
    <div class="field"><label>国策名（可中二）</label><input id="pf-name" value="${esc(p?.name || '')}" placeholder="例：先发制人 / 神清气爽 / 夜幕降临"></div>
    <div class="field"><label>规则原文（具体、可判定）</label><textarea id="pf-rule" placeholder="例：起床后30分钟内不得使用抖音、小红书">${esc(p?.rule || '')}</textarea></div>
    <div class="field"><label>类型</label><select id="pf-type">
      <option value="passive" ${p?.type === 'passive' ? 'selected' : ''}>被动 · 特定条件下不做某事 / 机制告示牌</option>
      <option value="semi" ${p?.type === 'semi' || !p ? 'selected' : ''}>半被动 · 挂靠在必然发生的触发点上</option>
      <option value="active" ${p?.type === 'active' ? 'selected' : ''}>主动 · 需要主动投入（慎用，决策负荷高）</option>
    </select></div>
    <div class="field"><label>触发条件（半被动必填）</label><input id="pf-trigger" value="${esc(p?.trigger || '')}" placeholder="例：回家进门时 / 在家吃完饭后"></div>
    <div class="field"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="pf-up" style="width:auto" ${p?.upgradeable ? 'checked' : ''}> 可强化升级（如作息逐级提前15分钟，可释放回退）</label></div>
    <button class="btn primary block" data-action="policy-save" data-id="${p?.id || ''}">${p ? '保存' : '存入国策库'}</button>
    ${p && !inTree(p.id) ? `<button class="btn red block" data-action="policy-delete" data-id="${p.id}" style="margin-top:8px">删除该国策</button>` : ''}
  `);
}
function policySave(id) {
  const name = $('#pf-name').value.trim(), rule = $('#pf-rule').value.trim();
  if (!name || !rule) { toast('名称和规则原文必填'); return; }
  const data = { name, rule, type: $('#pf-type').value, trigger: $('#pf-trigger').value.trim(), upgradeable: $('#pf-up').checked };
  if (id) Object.assign(policyById(id), data);
  else state.rsip.policies.push({ id: uid(), ...data, upgrades: 0, totalDays: 0, createdAt: dayStr() });
  closeModal(); touch();
}
function addForm(preselectPid) {
  const lib = state.rsip.policies.filter(p => !inTree(p.id));
  const groups = state.rsip.groups.filter(g => !state.rsip.tree.some(n => n.kind === 'group' && n.refId === g.id) && g.memberIds.every(pid => !inTree(pid)));
  const parentOpts = ['<option value="">— 作为根节点 —</option>']
    .concat(state.rsip.tree.map(n => `<option value="${n.id}">${esc(nodeLabel(n))}${n.kind === 'group' ? '（组）' : ''}</option>`));
  openModal(`
    <h2>添加国策到树</h2>
    <div class="m-sub">每天最多添加一个。只有今天已成功执行过的国策才有资格入树。</div>
    ${todayAdded() ? '<div class="notice red">今日已添加过国策，明天再来。</div>' : ''}
    <div class="field"><label>选择国策（来自国策库）</label><select id="at-pid">
      ${lib.map(p => `<option value="${p.id}" ${p.id === preselectPid ? 'selected' : ''}>${esc(p.name)}（内化 ${p.totalDays || 0} 天）</option>`).join('')}
      ${groups.map(g => `<option value="g:${g.id}">【组】${esc(g.name)}（${g.memberIds.length}策·容错${g.tolerance}）</option>`).join('')}
      ${!lib.length && !groups.length ? '<option value="">国策库为空，请先设计国策</option>' : ''}
    </select></div>
    <div class="field"><label>父节点（堆栈结构：父灭则子灭）</label><select id="at-parent">${parentOpts.join('')}</select></div>
    <div class="field"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="at-done" style="width:auto"> 我今天已成功执行了该国策的要求</label></div>
    <button class="btn primary block" data-action="add-confirm" ${todayAdded() ? 'disabled' : ''}>加入国策树</button>
    <button class="btn ghost block" data-action="policy-form" style="margin-top:8px">先去设计一个新国策</button>
  `);
}
function addConfirm() {
  if (!$('#at-done').checked) { toast('请先确认今天已成功执行'); return; }
  const v = $('#at-pid').value;
  if (!v) { toast('请选择国策'); return; }
  const parent = $('#at-parent').value || null;
  if (v.startsWith('g:')) addToTree('group', v.slice(2), parent);
  else addToTree('policy', v, parent);
}
function groupForm() {
  const lib = state.rsip.policies.filter(p => !inTree(p.id));
  openModal(`
    <h2>组建国策组</h2>
    <div class="m-sub">把相关国策打包：只要点亮数 ≥ 总数 − 容错名额，整组存活，子节点不受牵连。</div>
    <div class="field"><label>组名</label><input id="gf-name" placeholder="例：作息国策组 / 晨间国策组"></div>
    <div class="field"><label>容错名额（允许同时熄灭几策）</label><input id="gf-tol" type="number" min="0" max="5" value="1"></div>
    <div class="field"><label>选择成员（来自国策库，至少2个）</label>
      ${lib.map(p => `<label style="display:flex;align-items:center;gap:8px;padding:5px 0;font-size:.84rem"><input type="checkbox" class="gf-m" value="${p.id}" style="width:auto">${esc(p.name)}</label>`).join('') || '<div class="muted">国策库暂无可用国策</div>'}
    </div>
    <button class="btn primary block" data-action="group-save">创建国策组</button>
  `);
}
function groupSave() {
  const name = $('#gf-name').value.trim();
  const members = [...document.querySelectorAll('.gf-m:checked')].map(i => i.value);
  if (!name || members.length < 2) { toast('组名必填，成员至少2个'); return; }
  state.rsip.groups.push({ id: uid(), name, tolerance: Math.max(0, parseInt($('#gf-tol').value) || 0), memberIds: members });
  closeModal(); toast('国策组已创建，可添加到树'); touch();
}
function freezeForm() {
  const units = [];
  for (const n of state.rsip.tree) {
    if (n.kind === 'policy') units.push({ pid: n.refId, name: nodeLabel(n) });
    else groupById(n.refId)?.memberIds.forEach(pid => units.push({ pid, name: policyById(pid)?.name || '?' }));
  }
  openModal(`
    <h2>水密隔舱 · 不可抗力冻结</h2>
    <div class="m-sub">生病、出差等黑天鹅事件时，冻结受影响国策的结算。期限结束当天必须一次性重新满足全部被冻结国策，未满足者严格按规则熄灭。（何种事件算不可抗力，遵循下必为例）</div>
    ${state.rsip.freeze ? '<div class="notice red">已有冻结进行中，到期结算后自动解除。</div>' : ''}
    <div class="field"><label>事件原因</label><input id="fz-reason" placeholder="例：感冒发烧三天"></div>
    <div class="field"><label>冻结至（当天需重新结算）</label><input id="fz-until" type="date" min="${dayStr()}" value="${addDays(dayStr(), 3)}"></div>
    <div class="field"><label>受影响国策</label>
      ${units.map(u => `<label style="display:flex;align-items:center;gap:8px;padding:5px 0;font-size:.84rem"><input type="checkbox" class="fz-p" value="${u.pid}" style="width:auto">${esc(u.name)}</label>`).join('') || '<div class="muted">树上暂无国策</div>'}
    </div>
    <button class="btn primary block" data-action="freeze-confirm" ${state.rsip.freeze ? 'disabled' : ''}>启动冻结</button>
  `);
}
function freezeConfirm() {
  const reason = $('#fz-reason').value.trim();
  const until = $('#fz-until').value;
  const pids = [...document.querySelectorAll('.fz-p:checked')].map(i => i.value);
  if (!reason || !until || !pids.length) { toast('原因、期限、国策均必填'); return; }
  if (until < dayStr()) { toast('期限不能早于今天'); return; }
  state.rsip.freeze = { reason, createdDate: dayStr(), untilDate: until, policyIds: pids };
  closeModal(); toast(`水密隔舱已启动：${pids.length} 策冻结至 ${until}`); touch();
}
function manualExtinguish(nodeId) {
  const n = nodeById(nodeId);
  if (!n) return;
  const ids = subtreeIds(nodeId);
  const names = ids.map(id => nodeLabel(nodeById(id)));
  openModal(`
    <h2>主动熄灭 · 递归回滚</h2>
    <div class="m-sub">崩塌是最高效的调试器。熄灭后以下 ${names.length} 个节点全部退回国策库，<b style="color:var(--green)">内化进度保留</b>，未来可重新加入。</div>
    <div class="notice red">${names.map(esc).join(' → ')}</div>
    <button class="btn red block" data-action="extinguish-confirm" data-id="${nodeId}">确认熄灭整条子树</button>
    <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">取消</button>
  `);
}
function upgradeNode(nodeId, delta) {
  const n = nodeById(nodeId);
  if (!n || n.kind !== 'policy') return;
  const p = policyById(n.refId);
  if (!p || !p.upgradeable) return;
  if (delta > 0) {
    if (p.lastUpgradeDate === dayStr()) { toast('今天已强化过该国策'); return; }
    p.upgrades = (p.upgrades || 0) + 1; p.lastUpgradeDate = dayStr();
    toast(`${p.name} 强化 +${p.upgrades}`);
  } else {
    if ((p.upgrades || 0) <= 0) return;
    p.upgrades--; toast(`已释放冗余，回退至 +${p.upgrades}`);
  }
  touch();
}
function winForm() {
  openModal(`
    <h2>赢麻了 · 记喜报</h2>
    <div class="m-sub">任何完成的任务、发生的好事都算。每晚复盘用最大喜报为今天命名。</div>
    <div class="field"><label>喜报内容</label><input id="win-text" placeholder="例：搞定圆锥曲线大题"></div>
    <div class="field"><label>定级</label><select id="win-size">
      <option value="1">小赢</option><option value="2" selected>中赢</option><option value="3">大赢</option>
    </select></div>
    <button class="btn primary block" data-action="win-confirm">记入今日喜报</button>
  `);
}
function winConfirm() {
  const text = $('#win-text').value.trim();
  if (!text) { toast('喜报内容必填'); return; }
  const d = dayStr();
  const day = state.rsip.days[d] || (state.rsip.days[d] = {});
  (day.wins = day.wins || []).push({ text, size: parseInt($('#win-size').value) });
  closeModal(); toast('喜报已记录'); touch();
}

/* ───────── 视图 ───────── */
let curTab = 'today';
function switchTab(t) {
  curTab = t;
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  render();
  window.scrollTo(0, 0);
}
function render() {
  const v = $('#view');
  const views = { today: viewToday, focus: viewFocus, tree: viewTree, review: viewReview, settings: viewSettings };
  v.innerHTML = views[curTab]();
  $('#review-badge').hidden = pendingDays().length === 0;
  tickUpdate();
}

/* — 今日 — */
function viewToday() {
  const elite = eliteChain();
  const lit = state.rsip.tree.length;
  const pending = pendingDays();
  const d = dayStr();
  const day = state.rsip.days[d] || {};
  const wins = day.wins || [];
  const topWin = wins.slice().sort((a, b) => b.size - a.size)[0];
  const streak = (() => { let s = 0, dd = d; if (!state.rsip.days[dd]?.settled) dd = addDays(dd, -1); while (state.rsip.days[dd]?.settled) { s++; dd = addDays(dd, -1); } return s; })();
  let banner = '';
  const r = state.ctdp.reserve, s = state.ctdp.session;
  if (r) {
    const left = r.deadlineTs - Date.now();
    banner = `<div class="count-banner reserve ${left <= 0 ? 'alarm' : ''}">
      <div class="muted small">${left <= 0 ? '⚠ 预约到期——立即坐上神圣座位！' : '预约倒计时 · 到点必须启动主任务'}</div>
      <div class="count-time num" data-countdown="reserve">${fmtClock(left)}</div>
      <div class="btn-row" style="margin-top:8px">
        ${elite ? `<button class="btn primary sm" data-action="start-focus" data-id="${elite.id}">启动精锐链</button>` : ''}
        <button class="btn sm" data-action="goto-focus">选择专注链</button>
        ${left <= 0 ? '<button class="btn red sm" data-action="reserve-ruling">违规判定</button>' : ''}
      </div></div>`;
  } else if (s) {
    const c = chainById(s.chainId);
    const left = s.startTs + s.minutes * 60e3 - Date.now();
    banner = `<div class="count-banner">
      <div class="muted small">${s.kind === 'scout' ? '侦查任务' : '专注进行中'} · ${esc(c?.name || '')} → #${(c?.nodes.length || 0) + 1}</div>
      <div class="count-time num" data-countdown="session">${fmtClock(left)}</div>
      <div class="btn-row" style="margin-top:8px"><button class="btn sm" data-action="goto-focus">进入专注面板</button></div></div>`;
  }
  return `
    <div class="hero-date">${fmtDateCN(d)}${topWin ? ` · 「${esc(topWin.text)}日」` : ''}</div>
    ${banner}
    ${pending.length ? `<div class="notice red">有 ${pending.length} 天待结算（${pending[0]} 起）——国策树等待你的每日判决。<button class="btn red sm" data-action="goto-review" style="margin-left:8px">去结算</button></div>` : ''}
    ${state.rsip.freeze ? `<div class="notice blue">水密隔舱进行中：${esc(state.rsip.freeze.reason)} · ${state.rsip.freeze.policyIds.length} 策冻结至 ${state.rsip.freeze.untilDate}</div>` : ''}
    <div class="stat-grid">
      <div class="stat"><b class="num">${elite ? elite.nodes.length : '—'}</b><span>精锐链节点</span></div>
      <div class="stat"><b class="num">${lit}</b><span>树上国策</span></div>
      <div class="stat"><b class="num">${streak}</b><span>连续结算天数</span></div>
    </div>
    <div class="quick-grid">
      <button class="quick gold" data-action="trigger-reserve"><b>打响指 · 预约</b><span>${state.settings.reserveMin} 分钟后开始专注</span></button>
      <button class="quick" data-action="goto-focus"><b>直接启动专注</b><span>坐上神圣座位</span></button>
      <button class="quick" data-action="win-form"><b>赢麻了 · 记喜报</b><span>今日 ${wins.length} 条</span></button>
      <button class="quick" data-action="goto-review"><b>每日结算</b><span>${state.rsip.days[d]?.settled ? '今日已结算 ✓' : '今日未结算'}</span></button>
    </div>
    ${wins.length ? `<div class="sec-title">今日喜报</div><div class="card">${wins.map(w => `<div class="win-item"><span class="w-size s${w.size}">${['', '小赢', '中赢', '大赢'][w.size]}</span>${esc(w.text)}</div>`).join('')}</div>` : ''}
    <div class="sec-title">作战信条</div>
    <div class="card muted small" style="line-height:1.9">
      善战者，胜于易胜者也。<br>
      能拆成三个国策，就不要用两个。<br>
      崩塌是调试器，内化进度永不丢失。<br>
      没有"下不为例"，只有"下必为例"。
    </div>`;
}

/* — 专注 — */
function viewFocus() {
  const s = state.ctdp.session;
  const r = state.ctdp.reserve;
  let html = '<div class="btn-row" style="margin-bottom:10px"><button class="btn ghost sm" data-action="precedent-lib">§ 判例库 · 永久法典</button></div>';
  if (r) {
    const left = r.deadlineTs - Date.now();
    const total = state.settings.reserveMin * 60e3;
    const pct = Math.max(0, Math.min(100, left / total * 100));
    html += `<div class="count-banner reserve ${left <= 0 ? 'alarm' : ''}">
      <div class="muted small">${left <= 0 ? '⚠ 预约到期！立即触发神圣座位信号' : '辅助链预约 · 倒计时'}</div>
      <div class="count-time num" data-countdown="reserve">${fmtClock(left)}</div>
      <div class="progress"><i data-progress="reserve" style="width:${pct}%"></i></div>
      ${left <= 0 ? '<button class="btn red block" data-action="reserve-ruling" style="margin-top:8px">超时了 · 进行下必为例判定</button>' : '<div class="muted small" style="margin-top:6px">在倒计时结束前启动任意主链任务，即为履约。</div>'}
    </div>`;
  }
  if (s) {
    const c = chainById(s.chainId);
    const left = s.startTs + s.minutes * 60e3 - Date.now();
    const total = s.minutes * 60e3;
    const pct = Math.max(0, Math.min(100, (1 - left / total) * 100));
    const done = left <= 0;
    html += `<div class="count-banner">
      <div class="muted small">${s.kind === 'scout' ? '侦查任务（放弃不受罚）' : '神圣座位 · 专注中'} — ${esc(c?.name || '')}</div>
      <div class="count-time num" data-countdown="session">${done ? '✓ 时间已满' : fmtClock(left)}</div>
      <div class="progress"><i data-progress="session" style="width:${pct}%"></i></div>
      <div class="muted small" style="margin:6px 0 10px">${esc(s.task || c?.task || '专注任务')} · 目标 #${(c?.nodes.length || 0) + 1}</div>
      ${s.kind !== 'scout' ? `<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px"><span class="muted small" style="flex-shrink:0">兵种</span><select id="session-branch" style="padding:5px 9px;font-size:.8rem">${BRANCHES.map(b => `<option ${s.branch === b ? 'selected' : ''}>${b}</option>`).join('')}</select></div>` : ''}
      <div class="btn-row">
        ${s.kind === 'scout' ? (done
          ? '<button class="btn green" data-action="scout-extend">升级为正式任务 · 计入链长</button><button class="btn" data-action="scout-finish">结束侦查 · 不计链长</button>'
          : '<button class="btn ghost sm" data-action="scout-abandon">放弃侦查（不受罚）</button>')
        : `<button class="btn green" data-action="session-complete" ${done ? '' : 'disabled'}>✓ 完成打卡</button>
        <button class="btn red sm" data-action="focus-ruling">提前结束 · 下必为例判定</button>`}
      </div>
      ${c?.precedents.length ? `<ul class="precedent-list">${c.precedents.map(p => `<li>${esc(p.text)}<span style="color:var(--faint)">（${p.date}）</span></li>`).join('')}</ul>` : ''}
    </div>`;
  }
  if (!r && !s) {
    html += `<button class="btn primary block" data-action="trigger-reserve" style="padding:15px">打响指 · 触发 ${state.settings.reserveMin} 分钟预约</button>
    <div class="muted small" style="text-align:center;margin:8px 0 4px">堵不如疏：先无压力地预约，让撞针刺开启动困难。</div>`;
  }
  const aux = state.ctdp.aux;
  html += `<div class="sec-title">辅助链（预约链）</div>
  <div class="card">
    <div class="chain-head"><div class="name">预约链 <span class="tag normal">辅助</span></div><div class="chain-n num">#${aux.nodes.length}<small>历史最佳 ${aux.best || 0}</small></div></div>
    ${aux.precedents.length ? `<ul class="precedent-list">${aux.precedents.map(p => `<li>${esc(p.text)}</li>`).join('')}</ul>` : '<div class="muted small">信号触发后限时启动主任务，履约即 +1。</div>'}
  </div>`;
  html += `<div class="sec-title">主链（任务链）</div>`;
  if (!state.ctdp.chains.length) {
    html += `<div class="empty">还没有专注链。先指定你的"神圣座位"。</div>`;
  }
  const sorted = state.ctdp.chains.slice().sort((a, b) => (a.kind === 'elite' ? -1 : 1) - (b.kind === 'elite' ? -1 : 1));
  for (const c of sorted) {
    const dots = c.nodes.slice(-40).map(n => `<i class="${n.kind === 'scout' ? 'scout' : ''}" title="#${n.n} ${n.date}"></i>`).join('');
    html += `<div class="card">
      <div class="chain-head">
        <div class="name">${esc(c.name)} <span class="tag ${c.kind}">${c.kind === 'elite' ? '精锐' : '普通'}</span></div>
        <div class="chain-n num">#${c.nodes.length}<small>最佳 ${c.best || 0}</small></div>
      </div>
      ${c.signal ? `<div class="muted small">信号：${esc(c.signal)}</div>` : ''}
      ${c.task ? `<div class="muted small">任务：${esc(c.task)} · ${c.minutes}min</div>` : ''}
      ${c.nodes.length ? `<div class="node-dots">${dots}${c.nodes.length > 40 ? `<span class="more">+${c.nodes.length - 40}</span>` : ''}</div>` : ''}
      ${c.formation ? (() => {
        const units = c.nodes.filter(n => n.kind !== 'scout').length;
        const { info, current } = calcFormation(c.formation, units);
        return `<div class="formation">${renderFormation(c.formation, info, current)}
          ${current ? `<div class="muted small" style="margin-top:5px">当前单元：${esc(current.name)} · 第${info[current.id].done + 1}单元</div>` : '<div class="muted small" style="margin-top:5px;color:var(--green)">✓ 编制已全部完成——大兵团作战胜利</div>'}</div>`;
      })() : ''}
      <div class="btn-row" style="margin-top:10px">
        <button class="btn primary sm" data-action="start-focus" data-id="${c.id}" ${s ? 'disabled' : ''}>启动专注</button>
        <button class="btn sm" data-action="start-scout" data-id="${c.id}" ${s ? 'disabled' : ''}>侦查 ${state.settings.scoutMin}min</button>
        <button class="btn ghost sm" data-action="formation-form" data-id="${c.id}">${c.formation ? '编制' : '三三制'}</button>
        <button class="btn ghost sm" data-action="chain-form" data-id="${c.id}">编辑</button>
      </div>
      ${c.precedents.length ? `<ul class="precedent-list">${c.precedents.map(p => `<li>${esc(p.text)}<span style="color:var(--faint)">（${p.date}）</span></li>`).join('')}</ul>` : ''}
    </div>`;
  }
  html += `<button class="btn block" data-action="chain-form">＋ 新建专注链</button>`;
  return html;
}

/* — 国策树 — */
function renderNode(n, isRoot) {
  const frozen = state.rsip.freeze && (n.kind === 'policy' ? isFrozen(n.refId, dayStr()) : groupById(n.refId)?.memberIds.some(pid => isFrozen(pid, dayStr())));
  let inner = '';
  if (n.kind === 'policy') {
    const p = policyById(n.refId);
    if (!p) return '';
    const pct = Math.min(100, (p.totalDays || 0) / HABIT_DAYS * 100);
    inner = `<div class="tcard lit ${frozen ? 'frozen' : ''}">
      <div class="t-head">
        <div class="t-name">${esc(p.name)}
          <span class="tag ${p.type}">${{ passive: '被动', semi: '半被动', active: '主动' }[p.type]}</span>
          ${p.upgradeable ? `<span class="tag up">+${p.upgrades || 0}</span>` : ''}
          ${frozen ? '<span class="tag frozen">冻结</span>' : ''}
        </div>
        <span class="muted small num">${n.litDays || 0}天</span>
      </div>
      <div class="t-rule">${esc(p.rule)}</div>
      <div class="habit-bar"><i style="width:${pct}%"></i></div>
      <div class="habit-label"><span>内化进度 ${p.totalDays || 0}/${HABIT_DAYS}</span><span>入树 ${n.addedDate}</span></div>
      <div class="t-actions">
        ${p.upgradeable ? `<button class="btn sm" data-action="upgrade" data-id="${n.id}" data-d="1">强化+1</button><button class="btn ghost sm" data-action="upgrade" data-id="${n.id}" data-d="-1">释放−1</button>` : ''}
        <button class="btn ghost sm" data-action="policy-form" data-id="${p.id}">编辑</button>
        <button class="btn red sm" data-action="extinguish" data-id="${n.id}">熄灭</button>
      </div>
    </div>`;
  } else {
    const g = groupById(n.refId);
    if (!g) return '';
    const lit = groupLitCount(n), total = g.memberIds.length;
    const alive = groupAlive(n);
    inner = `<div class="tcard group ${alive ? '' : 'dark'}">
      <div class="t-head">
        <div class="t-name">▣ ${esc(g.name)} <span class="tag active">组·容错${g.tolerance}</span></div>
        <span class="muted small num">${lit}/${total} 点亮</span>
      </div>
      <div class="group-members">
        ${g.memberIds.map(pid => {
          const p = policyById(pid);
          const dark = (n.darkMembers || []).includes(pid);
          const fz = isFrozen(pid, dayStr());
          return `<div class="gm ${dark ? 'dark' : ''}"><span><span class="dot"></span>${esc(p?.name || '?')}${fz ? ' ❄' : ''}</span><span class="num">${p?.totalDays || 0}天</span></div>`;
        }).join('')}
      </div>
      <div class="habit-label"><span>存活线：≥${Math.max(1, total - g.tolerance)} 策点亮</span><span>入树 ${n.addedDate}</span></div>
      <div class="t-actions"><button class="btn red sm" data-action="extinguish" data-id="${n.id}">熄灭整组</button></div>
    </div>`;
  }
  const kids = childrenOf(n.id).map(k => renderNode(k, false)).join('');
  return `<div class="tnode ${isRoot ? 'root' : ''}">${inner}${kids}</div>`;
}
function viewTree() {
  const roots = state.rsip.tree.filter(n => !n.parentId || !nodeById(n.parentId));
  const lib = state.rsip.policies.filter(p => !inTree(p.id));
  const f = state.rsip.freeze;
  return `
    ${f ? `<div class="notice blue">❄ 水密隔舱：${esc(f.reason)} · ${f.policyIds.length} 策冻结至 <b>${f.untilDate}</b>（当天须一次性重新满足）</div>` : ''}
    <div class="btn-row" style="margin-bottom:4px">
      <button class="btn primary" data-action="add-form" ${todayAdded() ? 'disabled' : ''}>＋ 今日加策${todayAdded() ? '（已用）' : ''}</button>
      <button class="btn" data-action="freeze-form">水密隔舱</button>
      <button class="btn ghost" data-action="group-form">组建国策组</button>
    </div>
    <div class="sec-title">国策树 · ${state.rsip.tree.length} 节点</div>
    ${roots.length ? `<div class="tree">${roots.map(n => renderNode(n, true)).join('')}</div>` : '<div class="empty">树是空的。从最鸡毛蒜皮、逆风局也能活下来的小国策开始。</div>'}
    <div class="sec-title">国策库（手牌）· ${lib.length}</div>
    ${lib.map(p => {
      const pct = Math.min(100, (p.totalDays || 0) / HABIT_DAYS * 100);
      return `<div class="lib-card">
        <div class="t-head" style="display:flex;justify-content:space-between;align-items:center">
          <div class="t-name">${esc(p.name)} <span class="tag ${p.type}">${{ passive: '被动', semi: '半被动', active: '主动' }[p.type]}</span></div>
          <span class="muted small num">内化 ${p.totalDays || 0}天</span>
        </div>
        <div class="t-rule muted small" style="margin-top:3px">${esc(p.rule)}</div>
        <div class="habit-bar"><i style="width:${pct}%"></i></div>
        <div class="t-actions">
          <button class="btn sm" data-action="add-form" data-id="${p.id}" ${todayAdded() ? 'disabled' : ''}>加入树</button>
          <button class="btn ghost sm" data-action="policy-form" data-id="${p.id}">编辑</button>
        </div>
      </div>`;
    }).join('') || '<div class="empty">国策库为空。</div>'}
    <button class="btn block" data-action="policy-form">＋ 设计新国策</button>
    <details class="help"><summary>好国策的三条军规</summary><ol>
      <li><b>零敲牛皮糖</b>：只放"最摆烂的一天也能活"的小规则进根部。能拆三个不用两个。</li>
      <li><b>农村包围城市</b>：久攻不下的难题先绕开，点亮周边小策后再回来。</li>
      <li><b>不战而屈人之兵</b>：多被动/半被动（砍选项），少主动（加负荷）。</li>
    </ol></details>`;
}

/* — 复盘 / 结算 — */
let settleMarks = {}; // pid -> 'ok'|'fail'
let settleDate = null;
function viewReview() {
  const pending = pendingDays();
  let html = '';
  if (pending.length) {
    const d = pending[0];
    if (settleDate !== d) { settleDate = d; settleMarks = {}; }
    const units = settleableUnits(d);
    const fz = state.rsip.freeze;
    const isUnfreezeDay = fz && d >= fz.untilDate;
    html += `<div class="sec-title">每日结算 · ${fmtDateCN(d)}${pending.length > 1 ? `（还有 ${pending.length - 1} 天排队）` : ''}</div>
    ${isUnfreezeDay ? '<div class="notice blue">水密隔舱今日到期：被冻结国策必须逐一重新判定，未满足者熄灭。</div>' : ''}
    <div class="card">
      ${units.map(u => {
        if (u.frozen) return `<div class="settle-row"><div class="s-name">${esc(u.name)}<small>❄ 冻结中，自动跳过</small></div><span class="tag frozen">冻结</span></div>`;
        const m = settleMarks[u.pid];
        return `<div class="settle-row">
          <div class="s-name">${esc(u.name)}${u.dark ? ' <span class="tag dark">已熄灭·可复燃</span>' : ''}<small>${esc(u.rule || '')}${u.groupName ? ` · ${esc(u.groupName)}` : ''}</small></div>
          <div class="seg">
            <button data-action="mark" data-id="${u.pid}" data-v="ok" class="${m === 'ok' ? 'ok-on' : ''}">达标</button>
            <button data-action="mark" data-id="${u.pid}" data-v="fail" class="${m === 'fail' ? 'fail-on' : ''}">违规</button>
          </div>
        </div>`;
      }).join('')}
      <div class="muted small" style="margin-top:10px">未标记视为「达标」。违规 = 该节点及全部子节点递归熄灭（内化进度保留）。结算后当日不可更改。</div>
      <button class="btn primary block" data-action="settle-confirm" data-date="${d}" style="margin-top:10px">宣判 · 完成 ${d} 结算</button>
    </div>`;
  } else {
    html += `<div class="sec-title">每日结算</div><div class="card"><div class="muted small">${state.rsip.tree.length ? '✓ 所有日期均已结算。' : '国策树为空，暂无需结算。'}</div></div>`;
  }
  // 统计
  const totalFocus = state.ctdp.chains.reduce((a, c) => a + c.nodes.reduce((x, n) => x + (n.minutes || 0), 0) + (c.runs || []).reduce((x, r) => x + (r.minutes || 0), 0), 0);
  const bestChain = state.ctdp.chains.reduce((a, c) => Math.max(a, c.best || 0, c.nodes.length), 0);
  const topHabit = state.rsip.policies.slice().sort((a, b) => (b.totalDays || 0) - (a.totalDays || 0)).slice(0, 5);
  html += `<div class="sec-title">战绩</div>
  <div class="stat-grid">
    <div class="stat"><b class="num">${(totalFocus / 60).toFixed(1)}</b><span>累计专注小时</span></div>
    <div class="stat"><b class="num">${bestChain}</b><span>最长专注链</span></div>
    <div class="stat"><b class="num">${state.rsip.collapses.reduce((a, c) => a + c.count, 0)}</b><span>累计熄灭节点</span></div>
  </div>`;
  if (topHabit.length && topHabit[0].totalDays) {
    html += `<div class="card"><h3>内化排行</h3>${topHabit.filter(p => p.totalDays).map(p => `
      <div class="gm"><span>${esc(p.name)}</span><span class="num">${p.totalDays}/${HABIT_DAYS}天</span></div>
      <div class="habit-bar"><i style="width:${Math.min(100, p.totalDays / HABIT_DAYS * 100)}%"></i></div>`).join('')}</div>`;
  }
  // 崩塌日志
  if (state.rsip.collapses.length) {
    html += `<div class="sec-title">崩塌日志（调试器）</div><div class="card">` +
      state.rsip.collapses.slice(-8).reverse().map(c => `<div class="day-log"><div class="d-head"><span>${c.date}</span><span class="muted">${c.count} 节点熄灭</span></div><div class="muted small">${c.names.map(esc).join('、')}</div></div>`).join('') + '</div>';
  }
  // 历史
  const days = Object.keys(state.rsip.days).sort().reverse().slice(0, 14);
  if (days.length) {
    html += `<div class="sec-title">近期日志</div><div class="card">` + days.map(d => {
      const day = state.rsip.days[d];
      const wins = day.wins || [];
      const top = wins.slice().sort((a, b) => b.size - a.size)[0];
      const res = day.results || {};
      const ok = Object.values(res).filter(r => r === 'ok').length, fail = Object.values(res).filter(r => r === 'fail').length;
      return `<div class="day-log"><div class="d-head"><span>${d}${top ? ` 「${esc(top.text)}日」` : ''}</span><span class="muted">${day.settled ? `✓ ${ok}达标 ${fail}违规` : '未结算'}</span></div>
      ${wins.map(w => `<div class="win-item"><span class="w-size s${w.size}">${['', '小赢', '中赢', '大赢'][w.size]}</span>${esc(w.text)}</div>`).join('')}</div>`;
    }).join('') + '</div>';
  }
  return html;
}
function settleConfirm(date) {
  const units = settleableUnits(date).filter(u => !u.frozen);
  const results = {};
  for (const u of units) results[u.pid] = settleMarks[u.pid] || 'ok';
  const fails = units.filter(u => results[u.pid] === 'fail');
  if (fails.length) {
    const names = fails.map(u => u.name);
    openModal(`
      <h2>宣判确认</h2>
      <div class="m-sub">以下 ${fails.length} 项判为违规，将触发递归熄灭（含全部子节点）。国策退回国策库，内化进度保留。</div>
      <div class="notice red">${names.map(esc).join('、')}</div>
      <button class="btn red block" data-action="settle-apply" data-date="${date}">确认宣判</button>
      <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">返回修改</button>
    `);
  } else {
    applySettlement(date, results);
    settleDate = null; settleMarks = {};
  }
}

/* — 设置 — */
function viewSettings() {
  const st = state.settings;
  const last = syncCfg.last ? new Date(syncCfg.last).toLocaleString('zh-CN') : '从未';
  return `
    <div class="sec-title">云同步 · GitHub 私有仓库</div>
    <div class="card">
      <div class="muted small" style="margin-bottom:10px">数据仓库：<code>${DATA_REPO.owner}/${DATA_REPO.repo}</code>（私有）。令牌只保存在本设备浏览器中，绝不上传。</div>
      <div class="field"><label style="font-size:.76rem;color:var(--dim);display:block;margin-bottom:5px">访问令牌（fine-grained PAT）</label>
        <input id="set-pat" type="password" value="${esc(syncCfg.pat)}" placeholder="github_pat_…"></div>
      <div class="btn-row">
        <button class="btn primary sm" data-action="sync-save">保存并连接</button>
        <button class="btn sm" data-action="sync-now">立即同步</button>
      </div>
      <div class="muted small" style="margin-top:8px">上次同步：${last}</div>
      <details class="help"><summary>如何获取令牌（每台设备做一次）</summary><ol>
        <li>打开 github.com → 右上头像 → Settings</li>
        <li>左栏最下 Developer settings → Personal access tokens → <b>Fine-grained tokens</b> → Generate new token</li>
        <li>名字随意（如 ctdp-sync），Expiration 选长一些；Repository access 选 <b>Only select repositories</b> → 勾选 <b>ctdp-data</b></li>
        <li>Permissions → Repository permissions → <b>Contents</b> 设为 <b>Read and write</b></li>
        <li>Generate token，复制生成的 github_pat_ 开头的串，粘贴到上面的输入框</li>
      </ol></details>
    </div>
    <div class="sec-title">协议参数</div>
    <div class="card">
      <div class="set-row"><div class="s-label">专注时长<small>神圣座位单次任务（分钟）</small></div><input type="number" id="set-focus" min="5" max="240" value="${st.focusMin}"></div>
      <div class="set-row"><div class="s-label">预约时延<small>打响指后必须启动的分钟数</small></div><input type="number" id="set-reserve" min="1" max="120" value="${st.reserveMin}"></div>
      <div class="set-row"><div class="s-label">侦查任务<small>低阻力启动（分钟）</small></div><input type="number" id="set-scout" min="1" max="30" value="${st.scoutMin}"></div>
      <div class="set-row"><div class="s-label">日界线<small>凌晨几点前算前一天（0-6时）</small></div><input type="number" id="set-daystart" min="0" max="6" value="${st.dayStartHour}"></div>
      <button class="btn block sm" data-action="settings-save" style="margin-top:10px">保存参数</button>
    </div>
    <div class="sec-title">通知与数据</div>
    <div class="card">
      <div class="set-row"><div class="s-label">倒计时提醒<small>预约到期 / 专注完成时通知</small></div><button class="btn sm" data-action="ask-notify">${('Notification' in window && Notification.permission === 'granted') ? '已开启 ✓' : '开启通知'}</button></div>
      <div class="set-row"><div class="s-label">数据备份<small>导出/导入 JSON（含全部纪录）</small></div>
        <div class="btn-row"><button class="btn sm" data-action="export">导出</button><button class="btn sm" data-action="import">导入</button></div></div>
      <div class="set-row"><div class="s-label" style="color:var(--red)">全部重置<small>清空本设备与云端所有数据</small></div><button class="btn red sm" data-action="reset-all">重置</button></div>
    </div>
    <div class="muted small" style="text-align:center;margin:18px 0;line-height:1.8">
      基于《如何提高自制力？》中的 CTDP / RSIP 方法构建<br>
      方法版权归原作者所有 · 本应用仅供个人使用
    </div>`;
}

/* ───────── 弹窗 / 事件 ───────── */
let modalLocked = false;
function openModal(html, locked = false) { modalLocked = locked; $('#modal').innerHTML = html; $('#modal-mask').classList.add('show'); }
function closeModal() { modalLocked = false; $('#modal-mask').classList.remove('show'); }
$('#modal-mask').addEventListener('click', e => { if (e.target === e.currentTarget && !modalLocked) closeModal(); });

document.addEventListener('click', e => {
  const tabBtn = e.target.closest('nav button[data-tab]');
  if (tabBtn) { switchTab(tabBtn.dataset.tab); return; }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action, id = el.dataset.id;
  const acts = {
    'goto-settings': () => switchTab('settings'),
    'goto-focus': () => switchTab('focus'),
    'goto-review': () => switchTab('review'),
    'close-modal': closeModal,
    'trigger-reserve': triggerReserve,
    'start-focus': () => startSession(id, 'focus'),
    'start-scout': () => startSession(id, 'scout'),
    'session-complete': completeSession,
    'scout-extend': extendScout,
    'scout-abandon': abandonScout,
    'scout-finish': () => { state.ctdp.session = null; toast('侦查完成，不影响链长'); touch(); },
    'precedent-lib': precedentLib,
    'focus-ruling': focusRuling,
    'rule-break': ruleBreak,
    'rule-allow': ruleAllowForm,
    'rule-allow-confirm': ruleAllowConfirm,
    'reserve-ruling': reserveRuling,
    'reserve-break': reserveBreak,
    'reserve-allow': reserveAllowForm,
    'reserve-allow-confirm': reserveAllowConfirm,
    'chain-form': () => chainForm(id),
    'chain-save': () => chainSave(id),
    'formation-form': () => formationForm(id),
    'formation-create': () => formationCreate(id),
    'formation-save': () => formationSave(id),
    'formation-delete': () => { const c = chainById(id); if (c) c.formation = null; closeModal(); toast('编制已解散'); touch(); },
    'chain-delete': () => {
      const c = chainById(id);
      openModal(`<h2>删除专注链</h2><div class="m-sub">「${esc(c?.name)}」的节点、判例、历史将全部删除，不可恢复。</div>
        <button class="btn red block" data-action="chain-delete-yes" data-id="${id}">确认删除</button>
        <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">取消</button>`);
    },
    'chain-delete-yes': () => {
      if (state.ctdp.session?.chainId === id) state.ctdp.session = null;
      state.ctdp.chains = state.ctdp.chains.filter(c => c.id !== id);
      closeModal(); touch();
    },
    'policy-form': () => policyForm(id),
    'policy-save': () => policySave(id),
    'policy-delete': () => {
      state.rsip.policies = state.rsip.policies.filter(p => p.id !== id);
      state.rsip.groups.forEach(g => g.memberIds = g.memberIds.filter(x => x !== id));
      closeModal(); touch();
    },
    'add-form': () => addForm(id),
    'add-confirm': addConfirm,
    'group-form': groupForm,
    'group-save': groupSave,
    'freeze-form': freezeForm,
    'freeze-confirm': freezeConfirm,
    'extinguish': () => manualExtinguish(id),
    'extinguish-confirm': () => {
      const names = [];
      extinguishNode(id, dayStr(), names);
      state.rsip.collapses.push({ date: dayStr(), names, count: names.length });
      closeModal(); toast(`${names.length} 个节点已熄灭，退回国策库`); touch();
    },
    'upgrade': () => upgradeNode(id, parseInt(el.dataset.d)),
    'win-form': winForm,
    'win-confirm': winConfirm,
    'mark': () => {
      const pid = id, v = el.dataset.v;
      settleMarks[pid] = settleMarks[pid] === v ? undefined : v;
      render();
    },
    'settle-confirm': () => settleConfirm(el.dataset.date),
    'settle-apply': () => {
      const date = el.dataset.date;
      const units = settleableUnits(date).filter(u => !u.frozen);
      const results = {};
      for (const u of units) results[u.pid] = settleMarks[u.pid] || 'ok';
      closeModal();
      applySettlement(date, results);
      settleDate = null; settleMarks = {};
    },
    'sync-save': async () => {
      syncCfg.pat = $('#set-pat').value.trim();
      saveSyncCfg();
      if (!syncCfg.pat) { setSyncStatus('off'); toast('已清除令牌'); return; }
      toast('正在连接…');
      await pullRemote(false);
      if (syncStatus === 'ok') toast('✓ 同步已连接');
    },
    'sync-now': async () => {
      if (!syncCfg.pat) { toast('请先配置令牌'); return; }
      await pullRemote(false);
      if (syncStatus === 'ok') toast('✓ 同步完成');
    },
    'settings-save': () => {
      state.settings.focusMin = Math.max(5, parseInt($('#set-focus').value) || 60);
      state.settings.reserveMin = Math.max(1, parseInt($('#set-reserve').value) || 15);
      state.settings.scoutMin = Math.max(1, parseInt($('#set-scout').value) || 5);
      state.settings.dayStartHour = Math.min(6, Math.max(0, parseInt($('#set-daystart').value) || 4));
      toast('参数已保存'); touch();
    },
    'ask-notify': async () => {
      if (!('Notification' in window)) { toast('此浏览器不支持通知'); return; }
      const p = await Notification.requestPermission();
      toast(p === 'granted' ? '通知已开启' : '通知被拒绝'); render();
    },
    'export': () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const aEl = document.createElement('a');
      aEl.href = URL.createObjectURL(blob);
      aEl.download = `ctdp-backup-${dayStr()}.json`;
      aEl.click(); URL.revokeObjectURL(aEl.href);
    },
    'import': () => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json';
      inp.onchange = () => {
        const f = inp.files[0];
        if (!f) return;
        const rd = new FileReader();
        rd.onload = () => {
          try {
            const j = JSON.parse(rd.result);
            if (!j.ctdp || !j.rsip) throw new Error('格式不符');
            openModal(`<h2>导入确认</h2><div class="m-sub">将用备份（${esc(j.updatedAt || '')}）覆盖当前全部数据。</div>
              <button class="btn primary block" id="import-yes">确认导入</button>
              <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">取消</button>`);
            $('#import-yes').onclick = () => { state = j; closeModal(); touch(); toast('导入完成'); };
          } catch (err) { toast('导入失败：' + err.message); }
        };
        rd.readAsText(f);
      };
      inp.click();
    },
    'reset-all': () => {
      openModal(`<h2>全部重置</h2><div class="m-sub">专注链、判例、国策树、内化进度、历史——全部清空，并同步覆盖云端。此操作不可恢复，建议先导出备份。</div>
        <button class="btn red block" data-action="reset-yes">我确认要清空一切</button>
        <button class="btn ghost block" data-action="close-modal" style="margin-top:8px">取消</button>`);
    },
    'reset-yes': () => { state = defaultState(); closeModal(); touch(); toast('已重置'); },
  };
  if (acts[a]) acts[a]();
});

document.addEventListener('change', e => {
  if (e.target.id === 'session-branch' && state.ctdp.session) {
    state.ctdp.session.branch = e.target.value; touch();
  }
});

/* ───────── 秒级心跳 ───────── */
function tickUpdate() {
  const r = state.ctdp.reserve, s = state.ctdp.session;
  document.querySelectorAll('[data-countdown="reserve"]').forEach(el => {
    if (!r) return;
    const left = r.deadlineTs - Date.now();
    el.textContent = left <= 0 ? '00:00' : fmtClock(left);
  });
  document.querySelectorAll('[data-progress="reserve"]').forEach(el => {
    if (!r) return;
    el.style.width = Math.max(0, (r.deadlineTs - Date.now()) / (state.settings.reserveMin * 60e3) * 100) + '%';
  });
  document.querySelectorAll('[data-countdown="session"]').forEach(el => {
    if (!s) return;
    const left = s.startTs + s.minutes * 60e3 - Date.now();
    el.textContent = left <= 0 ? '✓ 时间已满' : fmtClock(left);
  });
  document.querySelectorAll('[data-progress="session"]').forEach(el => {
    if (!s) return;
    const total = s.minutes * 60e3;
    el.style.width = Math.min(100, (Date.now() - s.startTs) / total * 100) + '%';
  });
}
let lastDay = dayStr();
setInterval(() => {
  tickUpdate();
  const r = state.ctdp.reserve;
  if (r && !r.expired && Date.now() >= r.deadlineTs) {
    r.expired = true; saveLocal();
    beep(4); notify('预约到期', '立即坐上神圣座位！否则进行下必为例判定');
    render();
    if (!$('#modal-mask').classList.contains('show')) reserveRuling();
  }
  const s = state.ctdp.session;
  if (s && !s.doneNotified && Date.now() >= s.startTs + s.minutes * 60e3) {
    s.doneNotified = true; saveLocal();
    beep(2); notify('专注时间已满', s.kind === 'scout' ? '侦查完成！可打卡或延长' : '可以打卡铭刻节点了');
    render();
  }
  const d = dayStr();
  if (d !== lastDay) { lastDay = d; render(); }
}, 1000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { pullRemote(true); render(); }
});
window.addEventListener('online', () => pullRemote(true));

/* ───────── 启动 ───────── */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
setSyncStatus(syncCfg.pat ? 'busy' : 'off');
render();
pullRemote(true);