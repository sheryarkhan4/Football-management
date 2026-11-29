/* ===================== State & helpers ===================== */
let S = { settings: { name: 'League', format: 'league' }, teams: [], players: [], matches: [], standings: [], scorers: [], users: [], cards: [], cs: [], seasons: [], seasonCache: {}, byName: {} };
let me = null, page = 'overview', mode = 'login', fxRound = 'all', pq = '', pteam = 'all', openMatch = {};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isAdmin = () => me && me.role === 'admin';
const isKO = () => S.settings.format === 'knockout';
const curMatches = () => S.matches.filter(m => m.stage === (isKO() ? 'ko' : 'league') && !m.bye);

function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 2600);
}
function crest(name, size = 26) {
  if (!name) return `<span class="crest tbd" style="--s:${size}px"></span>`;
  const t = S.byName[name];
  if (t && t.logo) return `<img class="crest" style="--s:${size}px" src="${esc(t.logo)}" alt="">`;
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const ini = name.split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return `<span class="crest ini" style="--s:${size}px;--h:${h}">${esc(ini)}</span>`;
}
const compLogo = size => S.settings.logo
  ? `<img class="clogo" style="--s:${size}px" src="${esc(S.settings.logo)}" alt="">`
  : `<svg class="clogo dflt" style="--s:${size}px" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="16" cy="16" r="13"/><path d="M16 9l6 4.4-2.3 7h-7.4l-2.3-7z" fill="currentColor" stroke="none"/><path d="M16 9V3M22 13.4l5.5-2M19.7 20.4l3.5 5M12.3 20.4l-3.5 5M10 13.4l-5.5-2"/></svg>`;
const team = (name, size) => { const t = name && S.byName[name]; return `<span class="team${t ? ' lnkw' : ''}"${t ? ` onclick="openTeam(${t.id})"` : ''}>${crest(name, size)}<span>${esc(name || 'TBD')}</span></span>`; };
const koRounds = () => Math.max(0, ...S.matches.filter(m => m.stage === 'ko').map(m => m.round));
function roundName(r) {
  if (!isKO()) return 'Matchday ' + r;
  const d = koRounds() - r;
  return d === 0 ? 'Final' : d === 1 ? 'Semi-finals' : d === 2 ? 'Quarter-finals' : 'Round of ' + 2 ** (d + 1);
}

async function api(path, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body !== undefined ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && me && !path.startsWith('/auth/')) { me = null; showLogin(false); throw new Error('Session expired. Please sign in again.'); }
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
async function load() {
  const reqs = ['/teams', '/players', '/matches', '/standings', '/scorers', '/settings', '/cards', '/cleansheets', '/seasons'].map(p => api(p));
  if (isAdmin()) reqs.push(api('/users'));
  const r = await Promise.all(reqs);
  [S.teams, S.players, S.matches, S.standings, S.scorers, S.settings, S.cards, S.cs, S.seasons] = r;
  S.users = r[9] || [];
  S.byName = Object.fromEntries(S.teams.map(t => [t.name, t]));
  render();
}
async function act(fn, ok) { try { await fn(); await load(); if (ok) toast(ok); } catch (e) { toast(e.message, true); } }

/* ===================== Authentication ===================== */
function showLogin(needsSetup) {
  if (needsSetup !== undefined && needsSetup !== null) mode = needsSetup ? 'setup' : 'login';
  $('#app').hidden = true; $('#login').hidden = false; drawLogin();
}
function drawLogin(err) {
  const setup = mode === 'setup', reg = mode === 'register' || setup;
  $('#login').innerHTML = `
  <div class="lside"><svg class="pitch" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice"><g fill="none" stroke="currentColor" stroke-width="1.6"><rect x="6" y="6" width="388" height="248"/><line x1="200" y1="6" x2="200" y2="254"/><circle cx="200" cy="130" r="38"/><rect x="6" y="78" width="62" height="104"/><rect x="332" y="78" width="62" height="104"/></g></svg>
    <h1>Run the<br>whole <em>season</em><br>from one screen.</h1>
    <p>Leagues, knockout cups, results, scorers and club crests, in one place.</p></div>
  <div class="lform"><form onsubmit="return doAuth(event)">
    <h2>${setup ? 'Set up your league' : reg ? 'Create account' : 'Sign in'}</h2>
    <span class="mu">${setup ? 'The first account becomes the administrator.' : 'Use your league account.'}</span>
    ${reg ? '<label>Your name</label><input id="an" autocomplete="name">' : ''}
    <label>Username</label><input id="au" required autocomplete="username" autofocus>
    <label>Password</label><input id="ap" type="password" required autocomplete="${reg ? 'new-password' : 'current-password'}" ${reg ? 'minlength="8" placeholder="8 characters or more"' : ''}>
    ${err ? `<div class="err">${esc(err)}</div>` : ''}
    ${reg && !setup ? '<div class="hint">New accounts can view only. An admin can grant edit rights.</div>' : ''}
    <button class="pri" type="submit">${setup ? 'Create admin account' : reg ? 'Create account' : 'Sign in'}</button>
    ${setup ? '' : `<div class="swap">${reg ? 'Have an account? <a onclick="mode=\'login\';drawLogin()">Sign in</a>' : 'New here? <a onclick="mode=\'register\';drawLogin()">Create an account</a>'}</div>`}
  </form></div>`;
}
async function doAuth(e) {
  e.preventDefault();
  const reg = mode !== 'login';
  const body = { username: $('#au').value.trim(), password: $('#ap').value };
  if (reg) body.name = $('#an').value.trim();
  try { me = (await api(reg ? '/auth/register' : '/auth/login', 'POST', body)).user; await enter(); }
  catch (er) { drawLogin(er.message); }
  return false;
}
async function enter() { page = location.hash === '#live' ? 'live' : 'overview'; $('#login').hidden = true; $('#app').hidden = false; try { await load(); } catch (e) { toast(e.message, true); } }
async function logout() { await api('/auth/logout', 'POST').catch(() => {}); me = null; showLogin(false); }

/* ===================== Logo import ===================== */
function resizeImage(file, size = 128) {
  return new Promise((ok, no) => {
    if (!/^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(file.type)) return no(new Error('Choose a PNG, JPG or WebP image'));
    const fr = new FileReader();
    fr.onerror = () => no(new Error('Could not read the file'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => no(new Error('That file is not a valid image'));
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = c.height = size;
        const x = c.getContext('2d'), k = Math.min(size / img.width, size / img.height);   // fit inside the square
        const w = img.width * k, h = img.height * k;
        x.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        ok(c.toDataURL('image/png'));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
const uploadLogo = (id, input) => { const f = input.files[0]; if (!f) return;
  act(async () => api(`/teams/${id}/logo`, 'PUT', { logo: await prepLogo(f, 160) }), 'Logo updated'); };
const removeLogo = id => act(() => api(`/teams/${id}/logo`, 'PUT', { logo: null }), 'Logo removed');

/* ===================== Actions ===================== */
const addTeam = () => {
  const n = $('#nt').value.trim(); if (!n) return; const f = $('#nl').files[0];
  act(async () => { const { id } = await api('/teams', 'POST', { name: n }); if (f) await api(`/teams/${id}/logo`, 'PUT', { logo: await prepLogo(f, 160) }); }, 'Team added');
};
const delTeam = id => confirm('Remove this team with its players and matches? A drawn bracket will be broken.') && act(() => api('/teams/' + id, 'DELETE'), 'Team removed');
const addPlayer = () => { const name = $('#np').value.trim(); if (name) act(() => api('/players', 'POST', { name, team_id: $('#npt').value, pos: $('#npo').value }), 'Player registered'); };
const delPlayer = id => confirm('Remove this player?') && act(() => api('/players/' + id, 'DELETE'), 'Player removed');
const genLeague = dbl => confirm('Replace the current league fixtures and results?') && act(() => api('/fixtures/generate', 'POST', { mode: 'league', double: dbl }), 'League fixtures created');
const genCup = shuffle => confirm('Draw a new bracket? Existing cup results will be replaced.') && act(() => api('/fixtures/generate', 'POST', { mode: 'knockout', shuffle }), 'Bracket drawn');
const setFormat = f => act(() => api('/settings', 'PUT', { format: f }), f === 'knockout' ? 'Knockout format selected' : 'League format selected');
const saveSettings = () => act(() => api('/settings', 'PUT', { name: $('#cn').value, tagline: $('#ct').value, note: $('#cnote').value, qualify: $('#cq').value }), 'Saved');
const uploadCompLogo = input => { const f = input.files[0]; if (f) act(async () => api('/settings', 'PUT', { logo: await prepLogo(f, 192) }), 'Logo updated'); };
const clearCompLogo = () => act(() => api('/settings', 'PUT', { logo: '' }), 'Logo removed');
const saveScore = id => {
  const g = k => { const e = $('#' + k + id); return e ? e.value : ''; };
  const a = g('h'), b = g('a');
  act(() => api('/matches/' + id, 'PUT', a === '' && b === '' ? {} : { hg: a, ag: b, pen_h: g('ph'), pen_a: g('pa') }), 'Result saved');
};
const addGoal = id => act(() => api(`/matches/${id}/goals`, 'POST', { player_id: $('#gp' + id).value, minute: $('#gm' + id).value }), 'Goal added');
const addCard = id => act(() => api(`/matches/${id}/cards`, 'POST', { player_id: $('#cp' + id).value, type: $('#ck' + id).value, minute: $('#cm' + id).value }), 'Card added');
const rmCard = id => act(() => api('/cards/' + id, 'DELETE'), 'Card removed');
const saveKeepers = id => act(() => api(`/matches/${id}/keepers`, 'PUT', { hk: $('#kh' + id).value || null, ak: $('#ka' + id).value || null }), 'Keepers saved');
const rmGoal = id => act(() => api('/goals/' + id, 'DELETE'), 'Goal removed');
const toggleGoals = id => { openMatch[id] = !openMatch[id]; render(); };
const setRole = (id, role) => act(() => api(`/users/${id}/role`, 'PUT', { role }), 'Role updated');
const delUser = id => confirm('Delete this account?') && act(() => api('/users/' + id, 'DELETE'), 'Account deleted');
const go = p => { page = p; render(); window.scrollTo(0, 0); };

/* ===================== Building blocks ===================== */
const head = (kick, title, sub = '', extra = '') => `<div class="head">${compLogo(96)}<div class="cn">${esc(S.settings.name)}</div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}${extra ? `<div class="hx">${extra}</div>` : ''}</div>`;
const panel = (label, body) => `<section class="panel">${label ? `<h3 class="lbl">${label}</h3>` : ''}${body}</section>`;
const scoreHtml = m => m.played
  ? `<span class="sc">${m.hg}–${m.ag}${m.pen_h != null ? `<small>(${m.pen_h}–${m.pen_a}p)</small>` : ''}</span>` : '<span class="sc v">v</span>';
const tick = m => `<div class="tk"><span class="tn r">${esc(m.hn || 'TBD')}</span>${crest(m.hn, 24)}${scoreHtml(m)}${crest(m.an, 24)}<span class="tn">${esc(m.an || 'TBD')}</span></div>`;
const pitchSvg = '<svg class="pitch" viewBox="0 0 400 260"><g fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="6" width="388" height="248"/><line x1="200" y1="6" x2="200" y2="254"/><circle cx="200" cy="130" r="40"/><rect x="6" y="78" width="62" height="104"/><rect x="332" y="78" width="62" height="104"/></g></svg>';

function bracket() {
  const ms = S.matches.filter(m => m.stage === 'ko');
  if (!ms.length) return '<p class="mu">The bracket has not been drawn yet.</p>';
  const R = koRounds(); let cols = '';
  const row = (m, n, g, id, p) => `<div class="br ${m.winner && m.winner === id ? 'w' : ''} ${!n ? 'x' : ''}">${crest(n, 20)}<span class="bn">${n ? esc(n) : (m.bye ? 'Bye' : 'TBD')}</span><b>${m.played && !m.bye && g != null ? g : ''}${p != null ? `<small>(${p})</small>` : ''}</b></div>`;
  for (let r = 1; r <= R; r++) {
    const rm = ms.filter(m => m.round === r).sort((a, b) => a.slot - b.slot);
    cols += `<div class="bcol"><div class="bt">${roundName(r)}</div><div class="bm">${rm.map(m => `<div class="bc">${row(m, m.hn, m.hg, m.home, m.pen_h)}${row(m, m.an, m.ag, m.away, m.pen_a)}</div>`).join('')}</div></div>`;
  }
  return `<div class="bracket">${cols}</div>`;
}
function champion() {
  const f = S.matches.find(m => m.stage === 'ko' && m.round === koRounds() && m.slot === 0);
  const t = f && f.winner && S.teams.find(x => x.id === f.winner);
  return t ? `<div class="champ">${crest(t.name, 70)}<div><span class="kick">Champions</span><h2>${esc(t.name)}</h2></div></div>` : '';
}

/* ===================== Pages ===================== */
function overview() {
  const ms = curMatches(), played = ms.filter(m => m.played), goals = played.reduce((s, m) => s + m.hg + m.ag, 0);
  const recent = played.slice().sort((a, b) => b.round - a.round || b.id - a.id).slice(0, 5);
  const next = ms.filter(m => !m.played && m.hn && m.an).slice(0, 5);
  const lead = S.standings[0], ch = isKO() && S.matches.find(m => m.stage === 'ko' && m.round === koRounds() && m.slot === 0);
  let status;
  if (isKO()) {
    if (!S.matches.some(m => m.stage === 'ko')) status = 'The bracket has not been drawn yet.' + (isAdmin() ? ' Go to Competition to draw it.' : '');
    else if (ch && ch.winner) status = `${esc(S.teams.find(t => t.id === ch.winner).name)} won the cup.`;
    else { const cur = ms.find(m => !m.played); status = cur ? `${roundName(cur.round)} in progress.` : 'Waiting for results.'; }
  } else status = lead && lead.p ? `${esc(lead.name)} lead the table on ${lead.pts} points.` : (S.matches.some(m => m.stage === 'league') ? 'The season has not kicked off yet.' : 'No fixtures yet.' + (isAdmin() ? ' Go to Competition to create them.' : ''));
  const fig = (n, l) => `<div class="fig"><b>${n}</b><span>${l}</span></div>`;

  const rounds = [...new Set(ms.map(m => m.round))].sort((a, b) => a - b);
  const data = rounds.map(r => ({ r, g: played.filter(m => m.round === r).reduce((s, m) => s + m.hg + m.ag, 0) }));
  const mx = Math.max(1, ...data.map(d => d.g));
  const bars = data.some(d => d.g) ? `<div class="bars">${data.map(d => `<div><b>${d.g}</b><i style="height:${d.g / mx * 100}%"></i>${isKO() ? roundName(d.r).split(' ')[0].slice(0, 5) : 'R' + d.r}</div>`).join('')}</div>` : '<p class="mu">Appears once results are in.</p>';

  const qn = +S.settings.qualify || 0;
  const mini = S.standings.slice(0, 6).map((t, i) => `<tr class="${i < qn ? 'q' : ''}"><td class="rk">${i + 1}.</td><td class="n">${team(t.name, 26)}</td><td>${t.p}</td><td>${t.gf - t.ga}</td><td class="pts">${t.pts}</td></tr>`).join('');
  const mainTop = isKO() ? panel('Bracket', champion() + bracket())
    : panel('Standings', `<table><thead><tr><th></th><th class="n">Team</th><th>MP</th><th>GD</th><th>PTS</th></tr></thead><tbody>${mini || '<tr><td colspan="5" class="mu">No teams yet</td></tr>'}</tbody></table><p style="margin:6px 0 0;text-align:center"><button class="sm" onclick="go('table')">Full table</button></p>`);
  const scorers = S.scorers.slice(0, 5).map((s, i) => `<div class="rank"><span class="no">${i + 1}</span><div>${esc(s.name)}<br><span class="mu">${esc(s.team)}</span></div><span class="g">${s.goals}</span></div>`).join('') || '<p class="mu">No goals logged yet.</p>';

  return `<section class="hero">${compLogo(110)}<div class="cn">${esc(S.settings.name)}</div><h1>${isKO() ? 'Knockout cup' : 'Overview'}</h1><p>${status}</p>
    <div class="figs">${fig(S.teams.length, 'Teams')}${fig(S.players.length, 'Players')}${fig(played.length + '/' + ms.length, 'Played')}${fig(goals, 'Goals')}${fig(played.length ? (goals / played.length).toFixed(1) : '0.0', 'Per match')}</div></section>
  <div class="cols"><div>${mainTop}${panel('Goals per ' + (isKO() ? 'round' : 'matchday'), bars)}</div>
  <div>${panel('Next up', next.map(tick).join('') || '<p class="mu">Nothing scheduled.</p>')}${panel('Latest results', recent.map(tick).join('') || '<p class="mu">No results yet.</p>')}${panel('Top scorers', scorers)}</div></div>`;
}

function standingsPage() {
  const qn = +S.settings.qualify || 0;
  const rows = S.standings.map((t, i) => `<tr class="${i < qn ? 'q' : ''}"><td class="rk">${i + 1}.</td><td class="n">${team(t.name, 30)}</td><td>${t.p}</td><td>${t.w}</td><td>${t.d}</td><td>${t.l}</td><td>${t.gf}</td><td>${t.ga}</td><td class="pts">${t.pts}</td></tr>`).join('');
  const note = S.settings.note || (qn ? `The top ${qn} teams will qualify` : '');
  return head('League', 'Standings', '', `<button class="pri" onclick="sharePost('standings')">Download image</button>`) +
    `<div class="scroll"><table><thead><tr><th></th><th class="n">Team</th><th>MP</th><th>W</th><th>D</th><th>L</th><th>G</th><th>C</th><th>PTS</th></tr></thead><tbody>${rows || '<tr><td colspan="9" class="mu">No teams yet</td></tr>'}</tbody></table></div>` +
    (note ? `<p class="qnote">${esc(note)}</p>` : '');
}
function bracketPage() { return head('Knockout cup', 'Bracket', '', `<button class="pri" onclick="sharePost('bracket')">Download image</button>`) + champion() + panel('', bracket()) + '<p class="qnote">Winners advance. Drawn ties are decided on penalties.</p>'; }

function matchRow(m) {
  if (m.bye) return `<div class="mwrap bye"><div class="mrow">${team(m.hn || m.an, 24)}<span class="mu">advances (bye)</span></div></div>`;
  const a = isAdmin(), ko = m.stage === 'ko', tbd = !m.hn || !m.an, can = a && !tbd;
  let h = `<div class="mwrap"><div class="mrow"><span class="tn r">${esc(m.hn || 'TBD')}</span>${crest(m.hn, 24)}`;
  h += can ? `<span class="ed"><input type="number" min="0" id="h${m.id}" value="${m.hg ?? ''}"><span class="mu">–</span><input type="number" min="0" id="a${m.id}" value="${m.ag ?? ''}"></span>` : scoreHtml(m);
  h += `${crest(m.an, 24)}<span class="tn">${esc(m.an || 'TBD')}</span>`;
  if (can) {
    if (ko) h += `<span class="pen">pens<input type="number" min="0" id="ph${m.id}" value="${m.pen_h ?? ''}"><input type="number" min="0" id="pa${m.id}" value="${m.pen_a ?? ''}"></span>`;
    h += `<button class="pri sm" onclick="saveScore(${m.id})">Save</button><button class="sm" onclick="toggleGoals(${m.id})">Events</button>`;
  }
  h += '</div>';
  m.goals.forEach(g => h += `<div class="ev"><span style="color:var(--y)">●</span> ${esc(g.pn)} ${g.minute}’ ${a ? `<button class="x sm" onclick="rmGoal(${g.id})">Remove</button>` : ''}</div>`);
  (m.cards || []).forEach(c => h += `<div class="ev"><span class="cd ${c.type}"></span> ${esc(c.pn)} ${c.minute}’ ${a ? `<button class="x sm" onclick="rmCard(${c.id})">Remove</button>` : ''}</div>`);
  if (can && openMatch[m.id]) {
    const ps = S.players.filter(p => p.team_id === m.home || p.team_id === m.away);
    const popt = ps.map(p => `<option value="${p.id}">${esc(p.name)} (${esc(p.team)})</option>`).join('');
    const kopt = (tid, sel) => '<option value="">Auto</option>' + S.players.filter(p => p.team_id === tid && p.pos === 'GK').map(p => `<option value="${p.id}" ${sel === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    h += `<div class="ev">Goal <select id="gp${m.id}">${popt}</select><input type="number" id="gm${m.id}" min="1" max="130" placeholder="min"><button class="pri sm" onclick="addGoal(${m.id})">Add goal</button></div>
      <div class="ev">Card <select id="cp${m.id}">${popt}</select><select id="ck${m.id}"><option value="yellow">Yellow</option><option value="red">Red</option></select><input type="number" id="cm${m.id}" min="1" max="130" placeholder="min"><button class="pri sm" onclick="addCard(${m.id})">Add card</button></div>
      <div class="ev">Keepers <select id="kh${m.id}">${kopt(m.home, m.hk)}</select><select id="ka${m.id}">${kopt(m.away, m.ak)}</select><button class="sm" onclick="saveKeepers(${m.id})">Save</button><span class="mu">Auto uses the team’s only goalkeeper</span></div>${lineupBlock(m)}`;
  }
  return h + '</div>';
}
function fixturesPage() {
  const ms = S.matches.filter(m => m.stage === (isKO() ? 'ko' : 'league'));
  const rounds = [...new Set(ms.map(m => m.round))].sort((a, b) => a - b);
  const sel = `<select onchange="fxRound=this.value;render()"><option value="all">All rounds</option>${rounds.map(r => `<option value="${r}" ${fxRound == r ? 'selected' : ''}>${roundName(r)}</option>`).join('')}</select>`;
  const body = rounds.filter(r => fxRound === 'all' || fxRound == r).map(r =>
    panel('', `<div class="rhead">${roundName(r)}</div>${ms.filter(m => m.round === r).sort((a, b) => (a.slot || 0) - (b.slot || 0)).map(matchRow).join('')}`)).join('');
  return head(isKO() ? 'Knockout cup' : 'League', 'Fixtures', isAdmin() ? 'Enter scores' + (isKO() ? ', penalties' : '') + ' and goal scorers.' : 'Schedule and results.', sel) +
    (body || panel('', '<p class="mu">No fixtures yet.' + (isAdmin() ? ' Create them on the Competition page.' : '') + '</p>'));
}

function teamsPage() {
  let h = head('Clubs', 'Teams', `${S.teams.length} registered`);
  if (isAdmin()) h += panel('Add a team', `<div class="row"><input id="nt" placeholder="Team name"><label class="row mu" style="gap:6px">Logo <input id="nl" type="file" accept="image/png,image/jpeg,image/webp"></label>${circleToggle()}<button class="pri" onclick="addTeam()">Add team</button></div>`);
  return h + '<div class="tiles">' + S.teams.map(t => {
    const st = S.standings.find(x => x.id === t.id) || {}, n = S.players.filter(p => p.team_id === t.id).length;
    return `<div class="tile">${crest(t.name, 64)}<div><h3><a class="lnk" onclick="openTeam(${t.id})">${esc(t.name)}</a></h3><span class="mu">${n} players${isKO() ? '' : ` · ${st.pts || 0} pts`}</span></div>
      ${isAdmin() ? `<div class="actions"><span class="upl"><button class="sm">${t.logo ? 'Change logo' : 'Upload logo'}</button><input type="file" accept="image/png,image/jpeg,image/webp" onchange="uploadLogo(${t.id},this)"></span>
        ${t.logo ? `<button class="sm" onclick="circleTeamLogo(${t.id})">Crop circle</button><button class="sm" onclick="removeLogo(${t.id})">Clear</button>` : ''}<button class="x sm" onclick="delTeam(${t.id})">Remove</button></div>` : ''}</div>`; }).join('') + '</div>';
}

function playersList() {
  const q = pq.toLowerCase(), ps = S.players.filter(p => (pteam === 'all' || p.team_id == pteam) && p.name.toLowerCase().includes(q));
  return panel('', `<div class="scroll"><table><thead><tr><th>#</th><th class="n">Player</th><th class="n">Club</th><th>Pos</th><th>Apps</th><th>Goals</th><th>YC</th><th>RC</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>` +
    (ps.map((p, i) => `<tr><td class="rk">${i + 1}.</td><td class="n">${avatar(p, 24)} ${plink(p)}</td><td class="n">${team(p.team, 22)}</td><td>${esc(p.pos)}</td><td>${p.apps}</td><td class="pts">${p.goals}</td><td>${p.yellow}</td><td>${p.red}</td>${isAdmin() ? `<td><button class="x sm" onclick="delPlayer(${p.id})">Remove</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="9" class="mu">No players found.</td></tr>') + '</tbody></table></div>');
}
function playersPage() {
  let h = head('Squads', 'Players', `${S.players.length} registered`);
  if (isAdmin()) h += panel('Register a player', `<div class="row"><input id="np" placeholder="Player name"><select id="npt">${S.teams.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
    <select id="npo"><option>GK</option><option>DF</option><option selected>MF</option><option>FW</option></select><button class="pri" onclick="addPlayer()">Register</button></div>`);
  h += `<div class="row" style="margin-bottom:14px"><input placeholder="Search players" value="${esc(pq)}" oninput="pq=this.value;$('#plist').innerHTML=playersList()">
    <select onchange="pteam=this.value;$('#plist').innerHTML=playersList()"><option value="all">All clubs</option>${S.teams.map(t => `<option value="${t.id}" ${pteam == t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>`;
  return h + `<div id="plist">${playersList()}</div>`;
}

function statsPage() {
  const nm = (id, name) => { const p = S.players.find(x => x.id === id); return p ? plink(p) : esc(name); };
  const row = (i, id, name, sub, val) => `<div class="rank"><span class="no">${i + 1}</span><div>${nm(id, name)}<br><span class="mu">${esc(sub)}</span></div><span class="g">${val}</span></div>`;
  const byName = (a, b) => a.name.localeCompare(b.name);
  const yel = S.cards.filter(c => c.yellow > 0).sort((a, b) => b.yellow - a.yellow || byName(a, b)).slice(0, 8);
  const red = S.cards.filter(c => c.red > 0).sort((a, b) => b.red - a.red || byName(a, b)).slice(0, 8);
  const none = t => `<p class="mu">${t}</p>`;
  return head('Numbers', 'Stats', 'Goals, discipline and goalkeepers.', `<button class="pri" onclick="sharePost('scorers')">Download image</button>`) + `<div class="g2">
    ${panel('Top scorers', S.scorers.map((s, i) => row(i, s.id, s.name, s.team, s.goals)).join('') || none('No goals logged yet.'))}
    ${panel('Keeper clean sheets', S.cs.slice(0, 8).map((k, i) => row(i, k.id, k.name, k.team, k.n)).join('') || none('No clean sheets yet. Register goalkeepers (position GK) for your teams.'))}
    ${panel('Yellow cards', yel.map((c, i) => row(i, c.id, c.name, c.team, `<span class="cd yellow"></span>${c.yellow}`)).join('') || none('No yellow cards yet.'))}
    ${panel('Red cards', red.map((c, i) => row(i, c.id, c.name, c.team, `<span class="cd red"></span>${c.red}`)).join('') || none('No red cards yet.'))}
  </div>`;
}

function competitionPage() {
  const f = S.settings.format, opt = (k, t, d) => `<div class="opt ${f === k ? 'on' : ''}" onclick="setFormat('${k}')"><h3>${t}</h3><p>${d}</p></div>`;
  const fld = (id, label, val, extra = '') => `<div class="field"><label>${label}</label><input id="${id}" value="${esc(val)}" ${extra}></div>`;
  return head('Admin', 'Competition', 'Name, logo, format and fixtures.') +
    panel('Branding', `<div class="row" style="margin-bottom:16px">${compLogo(64)}<span class="upl"><button class="sm">${S.settings.logo ? 'Change logo' : 'Upload logo'}</button><input type="file" accept="image/png,image/jpeg,image/webp" onchange="uploadCompLogo(this)"></span>${S.settings.logo ? '<button class="sm" onclick="circleCompLogo()">Crop to circle</button><button class="sm" onclick="clearCompLogo()">Remove</button>' : ''}${circleToggle()}</div>
      ${fld('cn', 'Competition name', S.settings.name, 'maxlength="60"')}${fld('ct', 'Footer tagline', S.settings.tagline || '', 'maxlength="120" placeholder="e.g. Together we build a legacy"')}
      ${fld('cnote', 'Table note', S.settings.note || '', 'maxlength="160" placeholder="e.g. The top 2 teams will qualify for the semi-finals"')}
      <div class="field"><label>Highlighted qualifying places</label><input id="cq" type="number" min="0" max="32" value="${+S.settings.qualify || 0}"></div>
      <button class="pri" onclick="saveSettings()">Save</button>`) +
    panel('Format', `<div class="fmtgrid">${opt('league', 'League', 'Everyone plays everyone. Points decide the table.')}${opt('knockout', 'Knockout cup', 'Single elimination bracket. Lose and you are out.')}</div>
      <p class="mu" style="margin:12px 0 0">Each format keeps its own fixtures, so switching never deletes the other one.</p>`) +
    compExtras() +
    (f === 'league'
      ? panel('League fixtures', `<div class="row"><button class="pri" onclick="genLeague(false)">Single round-robin</button><button onclick="genLeague(true)">Double round-robin</button></div><p class="mu" style="margin:12px 0 0">Creating fixtures replaces the current league schedule and results.</p>`)
      : panel('Cup bracket', `<div class="row"><button class="pri" onclick="genCup(true)">Draw at random</button><button onclick="genCup(false)">Seed by registration order</button></div>
        <p class="mu" style="margin:12px 0 0">Works with any number of teams. Missing places become byes for the top seeds.</p>`));
}

function usersPage() {
  return head('Admin', 'Users', 'New sign-ups start as viewers.') + panel('', `<div class="scroll"><table><thead><tr><th class="n">Name</th><th class="n">Username</th><th>Role</th><th>Joined</th><th></th></tr></thead><tbody>` +
    S.users.map(u => `<tr><td class="n"><b>${esc(u.name)}</b>${u.id === me.id ? ' <span class="mu">(you)</span>' : ''}</td><td class="n mu">${esc(u.username)}</td>
      <td><select onchange="setRole(${u.id},this.value)"><option value="viewer" ${u.role === 'viewer' ? 'selected' : ''}>Viewer</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option></select></td>
      <td class="mu">${esc(u.created.slice(0, 10))}</td><td>${u.id === me.id ? '' : `<button class="x sm" onclick="delUser(${u.id})">Delete</button>`}</td></tr>`).join('') + '</tbody></table></div>');
}

/* ===================== Shell ===================== */
function render() {
  if (!me) return;
  onPageChange();
  const items = [['overview', 'Overview'], ['table', isKO() ? 'Bracket' : 'Table'], ['fixtures', 'Fixtures'], ['teams', 'Teams'], ['players', 'Players'], ['stats', 'Stats'], ['seasons', 'Seasons'], ['share', 'Share']];
  if (isAdmin()) items.push(['competition', 'Competition'], ['users', 'Users']);
  const cur = { team: 'teams', player: 'players', season: 'seasons' }[page] || page;
  $('#cname').textContent = S.settings.name; $('#mlogo').innerHTML = compLogo(30);
  $('#nav').innerHTML = items.map(([k, l]) => `<button class="${k === cur ? 'on' : ''}" onclick="go('${k}')">${l}</button>`).join('');
  $('#me').innerHTML = `<div class="who">${esc(me.name)}<small>${esc(me.role)}</small></div><button class="sm" onclick="go('live')">Live</button>${installEvt ? '<button class="sm" onclick="installApp()">Install</button>' : ''}<button class="sm" onclick="logout()">Sign out</button>`;
  const pages = { overview, table: isKO() ? bracketPage : standingsPage, fixtures: fixturesPage, teams: teamsPage, players: playersPage, stats: statsPage, seasons: seasonsPage, season: seasonPage, team: teamPage, player: playerPage, live: livePage, share: sharePage, competition: competitionPage, users: usersPage };
  $('#v').innerHTML = (pages[page] || overview)() + `<footer class="foot">${compLogo(38)}${S.settings.tagline ? `<div class="tl">${esc(S.settings.tagline)}</div>` : ''}</footer>`;
}

/* ===================== Share images (drawn on a canvas) ===================== */
const SIZES = { ig: ['Instagram post 4:5 · 1080×1350', 1080, 1350], sq: ['Instagram square · 1080×1080', 1080, 1080], story: ['Instagram story · 1080×1920', 1080, 1920], fb: ['Facebook post · 1200×630', 1200, 630] };
const POSTERS = { matchday: 'Matchday (results + table)', champion: 'Champions', awards: 'Awards (Golden Boot & Glove)', standings: 'Points table', scorers: 'Top scorers', cleansheets: 'Keeper clean sheets', yellow: 'Yellow cards', red: 'Red cards', results: 'Latest results', fixtures: 'Upcoming fixtures', bracket: 'Cup bracket' };
const FF = '"Montserrat","Arial Black",Arial,sans-serif';
let share = { type: 'standings', size: 'ig', fmt: 'png', season: 'current', round: null }, drawRun = 0;
const imgCache = {};
const sharePost = t => { share.type = t; go('share'); };
const loadImg = src => !src ? Promise.resolve(null) : (imgCache[src] ||= new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = src; }));

function sharePage() {
  setTimeout(drawPoster, 0);
  const opt = (obj, cur, f) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(f(v))}</option>`).join('');
  return head('Share', 'Share images', 'Download ready-made pictures for Instagram and Facebook.') +
    panel('', `<div class="row" style="justify-content:center"><select onchange="share.type=this.value;render()">${opt(POSTERS, share.type, v => v)}</select>
      <select onchange="share.size=this.value;drawPoster()">${opt(SIZES, share.size, v => v[0])}</select>
      <select onchange="share.fmt=this.value">${opt({ png: 'PNG', jpeg: 'JPEG' }, share.fmt, v => v)}</select>
      ${shareExtras()}<button class="pri" onclick="downloadPoster()">Download image</button></div>`) +
    '<div class="pv"><canvas id="pv"></canvas></div>';
}
function downloadPoster() {
  const c = $('#pv'); if (!c) return;
  const jpeg = share.fmt === 'jpeg';
  c.toBlob(b => {
    if (!b) return toast('Could not create the image', true);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `${(S.settings.name || 'league').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${share.type}.${jpeg ? 'jpg' : 'png'}`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, jpeg ? 'image/jpeg' : 'image/png', 0.93);
}

/* ---- canvas helpers ---- */
function pill(c, x, y, w, h, r, fill) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  c.fillStyle = fill; c.fill();
}
function txt(c, s, x, y, size, o = {}) {
  const font = z => `${o.style || 'normal'} ${o.weight || 700} ${z}px ${FF}`;
  c.font = font(size);
  if (o.max) while (c.measureText(String(s)).width > o.max && size > 9) { size -= 1; c.font = font(size); }
  c.fillStyle = o.color || '#fff'; c.textAlign = o.align || 'left'; c.textBaseline = 'middle';
  c.fillText(String(s), x, y);
}
function drawCrest(c, imgs, name, cx, cy, r) {
  if (!name) { c.beginPath(); c.arc(cx, cy, r, 0, 7); c.setLineDash([4, 4]); c.strokeStyle = 'rgba(130,170,255,.5)'; c.lineWidth = 2; c.stroke(); c.setLineDash([]); return; }
  const img = imgs[name];
  if (img) { const k = Math.min(2 * r / img.width, 2 * r / img.height); c.drawImage(img, cx - img.width * k / 2, cy - img.height * k / 2, img.width * k, img.height * k); return; }
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  c.beginPath(); c.arc(cx, cy, r, 0, 7); c.fillStyle = `hsl(${h} 55% 34%)`; c.fill();
  c.lineWidth = Math.max(1.5, r * .08); c.strokeStyle = `hsl(${h} 60% 62%)`; c.stroke();
  txt(c, name.split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase(), cx, cy + r * .04, r * .8, { align: 'center', weight: 800 });
}
function layoutRows(n, y0, y1, maxH, minH) {            // how big rows can be, and how many fit
  const avail = y1 - y0; let r = Math.min(maxH, avail / (n * 1.16));
  if (r < minH) { n = Math.max(1, Math.floor(avail / (minH * 1.16))); r = minH; }
  return { r, gap: r * .16, n };
}
const ROW = 'rgba(40,78,176,.5)', ROW2 = 'rgba(70,116,235,.62)', ROWQ = 'rgba(77,141,255,.7)';
const knName = (r, R) => { const d = R - r; return d === 0 ? 'FINAL' : d === 1 ? 'SEMI-FINALS' : d === 2 ? 'QUARTER-FINALS' : 'ROUND OF ' + 2 ** (d + 1); };

/* ---- poster bodies ---- */
function bodyStandings(c, imgs, W, y0, y1, P, land, fixed) {
  const rows = S.standings, lay = fixed || layoutRows(rows.length + 1, y0, y1, 78, land ? 30 : 44), r = lay.r, shown = Math.min(rows.length, lay.n - 1);
  const cw = (W - 2 * P) * .064, widths = [cw, cw, cw, cw, cw, cw, cw * 1.4], centers = []; let x = W - P - 10;
  for (let i = 6; i >= 0; i--) { centers[i] = x - widths[i] / 2; x -= widths[i]; }
  const nameX = P + r * 2.1, nameMax = x - 14 - nameX, qn = +S.settings.qualify || 0, labels = ['MP', 'W', 'D', 'L', 'G', 'C', 'PTS'];
  let y = y0;
  pill(c, P, y, W - 2 * P, r, r * .3, ROW2); txt(c, 'TEAM', nameX, y + r / 2, r * .3, { weight: 800 });
  labels.forEach((l, i) => txt(c, l, centers[i], y + r / 2, r * .3, { align: 'center', weight: 800 }));
  y += r + lay.gap;
  rows.slice(0, shown).forEach((t, i) => {
    pill(c, P, y, W - 2 * P, r, r * .3, i < qn ? ROWQ : ROW);
    txt(c, (i + 1) + '.', P + r * .7, y + r / 2, r * .38, { align: 'center', weight: 600 });
    drawCrest(c, imgs, t.name, P + r * 1.45, y + r / 2, r * .34);
    txt(c, t.name, nameX, y + r / 2, r * .38, { max: nameMax, weight: 700 });
    [t.p, t.w, t.d, t.l, t.gf, t.ga].forEach((v, k) => txt(c, v, centers[k], y + r / 2, r * .4, { align: 'center', weight: 600 }));
    txt(c, t.pts, centers[6], y + r / 2, r * .5, { align: 'center', weight: 800, style: 'italic' });
    y += r + lay.gap;
  });
  return y;
}
function bodyList(c, imgs, W, y0, y1, P, land, items) {
  if (!items.length) { txt(c, 'Nothing to show yet', W / 2, (y0 + y1) / 2, 34, { align: 'center', color: '#a7bbea' }); return; }
  const lay = layoutRows(items.length, y0, y1, 92, land ? 34 : 54), r = lay.r; let y = y0;
  items.slice(0, lay.n).forEach((it, i) => {
    pill(c, P, y, W - 2 * P, r, r * .3, i === 0 ? ROWQ : ROW);
    txt(c, i + 1, P + r * .7, y + r / 2, r * .5, { align: 'center', weight: 800, style: 'italic', color: i < 3 ? '#fff' : '#a7bbea' });
    drawCrest(c, imgs, it.team, P + r * 1.7, y + r / 2, r * .34);
    const nx = P + r * 2.35, mx = W - P - r * 2.1 - nx;
    txt(c, it.name, nx, y + r * .38, r * .36, { max: mx }); txt(c, it.sub, nx, y + r * .72, r * .26, { max: mx, weight: 500, color: '#a7bbea' });
    const vx = W - P - r * .55;
    txt(c, it.val, vx, y + r / 2, r * .56, { align: 'right', weight: 800, style: 'italic' });
    if (it.icon) { c.fillStyle = it.icon === 'red' ? '#ff4d4d' : '#ffd23f'; c.fillRect(vx - r * .75 - c.measureText(String(it.val)).width, y + r * .27, r * .24, r * .34); }
    y += r + lay.gap;
  });
}
function bodyMatches(c, imgs, W, y0, y1, P, land, list, upcoming, fixed) {
  if (!list.length) { txt(c, 'Nothing to show yet', W / 2, (y0 + y1) / 2, 34, { align: 'center', color: '#a7bbea' }); return y0; }
  const lay = fixed || layoutRows(list.length, y0, y1, 84, land ? 34 : 50), r = lay.r, cx = W / 2; let y = y0;
  list.slice(0, lay.n).forEach(m => {
    pill(c, P, y, W - 2 * P, r, r * .3, ROW);
    const bw = r * 2.3, bx = cx - bw / 2, cy = y + r / 2, nameMax = cx - bw / 2 - r * 1.3 - P - 6, up = upcoming || !m.played;
    pill(c, bx, y + r * .14, bw, r * .72, r * .2, '#050b24');
    txt(c, up ? 'VS' : `${m.hg}–${m.ag}`, cx, cy, r * (up ? .34 : .5), { align: 'center', weight: 800, style: 'italic', color: up ? '#a7bbea' : '#fff' });
    drawCrest(c, imgs, m.hn, bx - r * .6, cy, r * .34); drawCrest(c, imgs, m.an, bx + bw + r * .6, cy, r * .34);
    txt(c, m.hn || 'TBD', bx - r * 1.1, cy, r * .36, { align: 'right', max: nameMax }); txt(c, m.an || 'TBD', bx + bw + r * 1.1, cy, r * .36, { max: nameMax });
    y += r + lay.gap;
  });
  return y;
}
function bodyBracket(c, imgs, W, y0, y1, P) {
  const ms = S.matches.filter(m => m.stage === 'ko'), R = ms.length ? Math.max(...ms.map(m => m.round)) : 0;
  if (!R) { txt(c, 'The bracket has not been drawn yet', W / 2, (y0 + y1) / 2, 32, { align: 'center', color: '#a7bbea' }); return; }
  const gap = 20, colW = (W - 2 * P - gap * (R - 1)) / R, top = y0 + 40, bodyH = y1 - top, m1 = ms.filter(m => m.round === 1).length;
  const ch = Math.min(96, bodyH / m1 * .82), rh = ch / 2;
  for (let r = 1; r <= R; r++) {
    const x = P + (r - 1) * (colW + gap), rm = ms.filter(m => m.round === r).sort((a, b) => a.slot - b.slot), slotH = bodyH / rm.length;
    txt(c, knName(r, R), x + colW / 2, y0 + 14, 18, { align: 'center', weight: 800, style: 'italic', color: '#a7bbea', max: colW });
    rm.forEach((m, i) => {
      const y = top + i * slotH + (slotH - ch) / 2;
      pill(c, x, y, colW, ch, 12, ROW);
      [[m.hn, m.hg, m.home, m.pen_h], [m.an, m.ag, m.away, m.pen_a]].forEach(([n, g, id, pn], k) => {
        const ry = y + k * rh;
        if (m.winner && m.winner === id) pill(c, x + 2, ry + 2, colW - 4, rh - 4, 10, ROWQ);
        drawCrest(c, imgs, n || (m.bye ? '' : null), x + rh * .62, ry + rh / 2, rh * .3);
        txt(c, n || (m.bye ? 'Bye' : 'TBD'), x + rh * 1.1, ry + rh / 2, rh * .42, { max: colW - rh * 2.3, color: n ? '#fff' : '#a7bbea' });
        if (m.played && !m.bye && g != null) txt(c, g + (pn != null ? ` (${pn})` : ''), x + colW - 10, ry + rh / 2, rh * .5, { align: 'right', weight: 800, style: 'italic' });
      });
    });
  }
}

async function drawPoster() {
  const cv = $('#pv'); if (!cv) return;
  const run = ++drawRun, [, W, H] = SIZES[share.size];
  try { await Promise.race([Promise.all(['italic 800 40px Montserrat', '700 20px Montserrat', '600 20px Montserrat'].map(f => document.fonts.load(f))), new Promise(r => setTimeout(r, 1500))]); } catch (e) {}
  const imgs = {}, sv = await seasonView(share.season);
  await Promise.all([...S.teams.map(async t => { if (t.logo) imgs[t.name] = await loadImg(t.logo); }), (async () => { imgs.__comp = await loadImg(S.settings.logo); })()]);
  await preloadExtras(imgs, sv);
  if (run !== drawRun || $('#pv') !== cv) return;
  cv.width = W; cv.height = H; const c = cv.getContext('2d');
  const land = W / H > 1.5, sc = land ? .5 : Math.max(.8, H / 1350), P = Math.round(W * .055), qn = +S.settings.qualify || 0;

  // background
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0a1747'); g.addColorStop(1, '#050b24'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  const rg = c.createRadialGradient(W / 2, 0, 0, W / 2, 0, W * .85); rg.addColorStop(0, 'rgba(48,100,220,.6)'); rg.addColorStop(1, 'rgba(48,100,220,0)'); c.fillStyle = rg; c.fillRect(0, 0, W, H);

  // header: logo, competition name, big title
  let y = P * (land ? .5 : .9);
  const ls = 150 * sc;
  if (imgs.__comp) { const im = imgs.__comp, k = Math.min(ls / im.width, ls / im.height); c.drawImage(im, W / 2 - im.width * k / 2, y, im.width * k, im.height * k); y += ls + 14 * sc; }
  txt(c, headerName(sv).toUpperCase(), W / 2, y + 16 * sc, 30 * sc, { align: 'center', max: W - 2 * P }); y += 40 * sc;
  txt(c, posterTitle().toUpperCase(), W / 2, y + 50 * sc, 98 * sc, { align: 'center', weight: 800, style: 'italic', max: W - 2 * P, color: ['champion', 'awards'].includes(share.type) ? GOLD : '#fff' }); y += 120 * sc;

  // footer text
  const note = share.type === 'standings' ? (S.settings.note || (qn ? `The top ${qn} teams will qualify` : '')) : '';
  const tag = S.settings.tagline || S.settings.name || '';
  const footH = land ? 62 : Math.round(120 * sc);
  c.fillStyle = 'rgba(130,170,255,.3)'; c.fillRect(P, H - footH, W - 2 * P, 2);
  if (note) txt(c, note.toUpperCase(), W / 2, H - footH * .66, 17 * (land ? .85 : sc), { align: 'center', color: '#a7bbea', max: W - 2 * P });
  txt(c, tag, W / 2, H - footH * (note ? .28 : .48), 24 * (land ? .85 : sc), { align: 'center', style: 'italic', weight: 700, max: W - 2 * P });

  // body
  const y1 = H - footH - 16 * sc, t = share.type;
  if (t === 'standings') bodyStandings(c, imgs, W, y, y1, P, land);
  else if (t === 'scorers') bodyList(c, imgs, W, y, y1, P, land, S.scorers.map(s => ({ name: s.name, sub: s.team, team: s.team, val: s.goals })));
  else if (t === 'cleansheets') bodyList(c, imgs, W, y, y1, P, land, S.cs.slice(0, 10).map(k => ({ name: k.name, sub: k.team, team: k.team, val: k.n })));
  else if (t === 'yellow' || t === 'red') {
    const f = t === 'yellow' ? 'yellow' : 'red';
    bodyList(c, imgs, W, y, y1, P, land, S.cards.filter(x => x[f] > 0).sort((a, b) => b[f] - a[f] || a.name.localeCompare(b.name)).slice(0, 10).map(x => ({ name: x.name, sub: x.team, team: x.team, val: x[f], icon: f })));
  }
  else if (t === 'results') bodyMatches(c, imgs, W, y, y1, P, land, curMatches().filter(m => m.played).sort((a, b) => b.round - a.round || b.id - a.id).slice(0, 10), false);
  else if (t === 'fixtures') bodyMatches(c, imgs, W, y, y1, P, land, curMatches().filter(m => !m.played && m.hn && m.an).slice(0, 10), true);
  else if (t === 'bracket') bodyBracket(c, imgs, W, y, y1, P);
  else if (t === 'matchday') bodyMatchday(c, imgs, W, y, y1, P, land);
  else if (t === 'champion') bodyChampion(c, imgs, W, y, y1, P, land, sv);
  else if (t === 'awards') bodyAwards(c, imgs, W, y, y1, P, land, sv);
}

/* ===================== Auto-hide header on scroll ===================== */
let lastY = 0;
window.addEventListener('scroll', () => {
  const t = document.querySelector('.top'), y = window.scrollY;
  if (!t) return;
  if (y > lastY && y > 60) t.classList.add('hide');       // scrolling down: hide
  else if (y < lastY) t.classList.remove('hide');         // scrolling up: show again
  lastY = y;
}, { passive: true });

/* ===================== Boot ===================== */
(async () => {
  try {
    const s = await api('/auth/status');
    if (s.user) { me = s.user; await enter(); } else showLogin(s.needsSetup);
  } catch (e) { $('#login').hidden = false; $('#login').innerHTML = '<div class="lform"><div>Could not reach the server: ' + esc(e.message) + '</div></div>'; }
})();