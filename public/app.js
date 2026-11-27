/* ===================== State & helpers ===================== */
let S = { settings: { name: 'League', format: 'league' }, teams: [], players: [], matches: [], standings: [], scorers: [], users: [], byName: {} };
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
const team = (name, size) => `<span class="team">${crest(name, size)}<span>${esc(name || 'TBD')}</span></span>`;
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
  const reqs = ['/teams', '/players', '/matches', '/standings', '/scorers', '/settings'].map(p => api(p));
  if (isAdmin()) reqs.push(api('/users'));
  const r = await Promise.all(reqs);
  [S.teams, S.players, S.matches, S.standings, S.scorers, S.settings] = r;
  S.users = r[6] || [];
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
async function enter() { page = 'overview'; $('#login').hidden = true; $('#app').hidden = false; try { await load(); } catch (e) { toast(e.message, true); } }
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
  act(async () => api(`/teams/${id}/logo`, 'PUT', { logo: await resizeImage(f) }), 'Logo updated'); };
const removeLogo = id => act(() => api(`/teams/${id}/logo`, 'PUT', { logo: null }), 'Logo removed');

/* ===================== Actions ===================== */
const addTeam = () => {
  const n = $('#nt').value.trim(); if (!n) return; const f = $('#nl').files[0];
  act(async () => { const { id } = await api('/teams', 'POST', { name: n }); if (f) await api(`/teams/${id}/logo`, 'PUT', { logo: await resizeImage(f) }); }, 'Team added');
};
const delTeam = id => confirm('Remove this team with its players and matches? A drawn bracket will be broken.') && act(() => api('/teams/' + id, 'DELETE'), 'Team removed');
const addPlayer = () => { const name = $('#np').value.trim(); if (name) act(() => api('/players', 'POST', { name, team_id: $('#npt').value, pos: $('#npo').value }), 'Player registered'); };
const delPlayer = id => confirm('Remove this player?') && act(() => api('/players/' + id, 'DELETE'), 'Player removed');
const genLeague = dbl => confirm('Replace the current league fixtures and results?') && act(() => api('/fixtures/generate', 'POST', { mode: 'league', double: dbl }), 'League fixtures created');
const genCup = shuffle => confirm('Draw a new bracket? Existing cup results will be replaced.') && act(() => api('/fixtures/generate', 'POST', { mode: 'knockout', shuffle }), 'Bracket drawn');
const setFormat = f => act(() => api('/settings', 'PUT', { format: f }), f === 'knockout' ? 'Knockout format selected' : 'League format selected');
const saveName = () => { const n = $('#cn').value.trim(); if (n) act(() => api('/settings', 'PUT', { name: n }), 'Name saved'); };
const saveScore = id => {
  const g = k => { const e = $('#' + k + id); return e ? e.value : ''; };
  const a = g('h'), b = g('a');
  act(() => api('/matches/' + id, 'PUT', a === '' && b === '' ? {} : { hg: a, ag: b, pen_h: g('ph'), pen_a: g('pa') }), 'Result saved');
};
const addGoal = id => act(() => api(`/matches/${id}/goals`, 'POST', { player_id: $('#gp' + id).value, minute: $('#gm' + id).value }), 'Goal added');
const rmGoal = id => act(() => api('/goals/' + id, 'DELETE'), 'Goal removed');
const toggleGoals = id => { openMatch[id] = !openMatch[id]; render(); };
const setRole = (id, role) => act(() => api(`/users/${id}/role`, 'PUT', { role }), 'Role updated');
const delUser = id => confirm('Delete this account?') && act(() => api('/users/' + id, 'DELETE'), 'Account deleted');
const go = p => { page = p; render(); window.scrollTo(0, 0); };

/* ===================== Building blocks ===================== */
const head = (kick, title, sub = '', extra = '') => `<div class="head"><div><span class="kick">${kick}</span><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${extra}</div>`;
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

  // goals per round
  const rounds = [...new Set(ms.map(m => m.round))].sort((a, b) => a - b);
  const data = rounds.map(r => ({ r, g: played.filter(m => m.round === r).reduce((s, m) => s + m.hg + m.ag, 0) }));
  const mx = Math.max(1, ...data.map(d => d.g));
  const bars = data.some(d => d.g) ? `<div class="bars">${data.map(d => `<div><b>${d.g}</b><i style="height:${d.g / mx * 100}%"></i>${isKO() ? roundName(d.r).split(' ')[0].slice(0, 5) : 'R' + d.r}</div>`).join('')}</div>` : '<p class="mu">Appears once results are in.</p>';

  const mini = S.standings.slice(0, 6).map((t, i) => `<tr class="${i === 0 && t.p ? 'z1' : i < 3 ? 'z2' : ''}"><td>${i + 1}</td><td class="n">${team(t.name)}</td><td>${t.p}</td><td>${t.gf - t.ga}</td><td class="pts">${t.pts}</td></tr>`).join('');
  const mainTop = isKO() ? panel('Bracket', champion() + bracket())
    : panel('League table', `<table><thead><tr><th>#</th><th class="n">Club</th><th>P</th><th>GD</th><th>Pts</th></tr></thead><tbody>${mini || '<tr><td colspan="5" class="mu">No teams yet</td></tr>'}</tbody></table><p style="margin:12px 0 0"><button class="sm" onclick="go('table')">Full table</button></p>`);
  const scorers = S.scorers.slice(0, 5).map((s, i) => `<div class="rank"><span class="no">${i + 1}</span><div>${esc(s.name)}<br><span class="mu">${esc(s.team)}</span></div><span class="g">${s.goals}</span></div>`).join('') || '<p class="mu">No goals logged yet.</p>';

  return `<section class="hero">${pitchSvg}<span class="kick">${isKO() ? 'Knockout cup' : 'League'}</span><h1>${esc(S.settings.name)}</h1><p>${status}</p>
    <div class="figs">${fig(S.teams.length, 'Clubs')}${fig(S.players.length, 'Players')}${fig(played.length + '/' + ms.length, 'Played')}${fig(goals, 'Goals')}${fig(played.length ? (goals / played.length).toFixed(1) : '0.0', 'Per match')}</div></section>
  <div class="cols"><div>${mainTop}${panel('Goals per ' + (isKO() ? 'round' : 'matchday'), bars)}</div>
  <div>${panel('Next up', next.map(tick).join('') || '<p class="mu">Nothing scheduled.</p>')}${panel('Latest results', recent.map(tick).join('') || '<p class="mu">No results yet.</p>')}${panel('Top scorers', scorers)}</div></div>`;
}

function standingsPage() {
  const rows = S.standings.map((t, i) => `<tr class="${i === 0 && t.p ? 'z1' : i < 3 ? 'z2' : ''}"><td>${i + 1}</td><td class="n">${team(t.name, 28)}</td><td>${t.p}</td><td>${t.w}</td><td>${t.d}</td><td>${t.l}</td><td>${t.gf}</td><td>${t.ga}</td><td>${t.gf - t.ga}</td><td class="pts">${t.pts}</td>
    <td>${t.form.slice(-5).map(f => `<span class="f f${f}">${f}</span>`).join('')}</td></tr>`).join('');
  return head('League', 'Table', 'Points, then goal difference, then goals scored.') +
    panel('', `<div class="scroll"><table><thead><tr><th>#</th><th class="n">Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Pts</th><th>Form</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="legend"><span><i style="background:var(--y)"></i>Leader</span><span><i style="background:var(--b)"></i>Top three</span></div>`);
}
function bracketPage() { return head('Knockout cup', 'Bracket', 'Winners advance. Drawn ties are decided on penalties.') + champion() + panel('', bracket()); }

function matchRow(m) {
  if (m.bye) return `<div class="mwrap bye"><div class="mrow">${team(m.hn || m.an, 24)}<span class="mu">advances (bye)</span></div></div>`;
  const a = isAdmin(), ko = m.stage === 'ko', tbd = !m.hn || !m.an, can = a && !tbd;
  let h = `<div class="mwrap"><div class="mrow"><span class="tn r">${esc(m.hn || 'TBD')}</span>${crest(m.hn, 24)}`;
  h += can ? `<span class="ed"><input type="number" min="0" id="h${m.id}" value="${m.hg ?? ''}"><span class="mu">–</span><input type="number" min="0" id="a${m.id}" value="${m.ag ?? ''}"></span>` : scoreHtml(m);
  h += `${crest(m.an, 24)}<span class="tn">${esc(m.an || 'TBD')}</span>`;
  if (can) {
    if (ko) h += `<span class="pen">pens<input type="number" min="0" id="ph${m.id}" value="${m.pen_h ?? ''}"><input type="number" min="0" id="pa${m.id}" value="${m.pen_a ?? ''}"></span>`;
    h += `<button class="pri sm" onclick="saveScore(${m.id})">Save</button><button class="sm" onclick="toggleGoals(${m.id})">Goals</button>`;
  }
  h += '</div>';
  m.goals.forEach(g => h += `<div class="ev"><span style="color:var(--y)">●</span> ${esc(g.pn)} ${g.minute}’ ${a ? `<button class="x sm" onclick="rmGoal(${g.id})">Remove</button>` : ''}</div>`);
  if (can && openMatch[m.id]) {
    const ps = S.players.filter(p => p.team_id === m.home || p.team_id === m.away);
    h += `<div class="ev"><select id="gp${m.id}">${ps.map(p => `<option value="${p.id}">${esc(p.name)} (${esc(p.team)})</option>`).join('')}</select><input type="number" id="gm${m.id}" min="1" max="130" placeholder="min"><button class="pri sm" onclick="addGoal(${m.id})">Add goal</button></div>`;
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
  if (isAdmin()) h += panel('Add a team', `<div class="row"><input id="nt" placeholder="Team name"><label class="row mu" style="gap:6px">Logo <input id="nl" type="file" accept="image/png,image/jpeg,image/webp"></label><button class="pri" onclick="addTeam()">Add team</button></div>`);
  return h + '<div class="tiles">' + S.teams.map(t => {
    const st = S.standings.find(x => x.id === t.id) || {}, n = S.players.filter(p => p.team_id === t.id).length;
    return `<div class="tile">${crest(t.name, 64)}<div><h3>${esc(t.name)}</h3><span class="mu">${n} players${isKO() ? '' : ` · ${st.pts || 0} pts`}</span></div>
      ${isAdmin() ? `<div class="actions"><span class="upl"><button class="sm">${t.logo ? 'Change logo' : 'Upload logo'}</button><input type="file" accept="image/png,image/jpeg,image/webp" onchange="uploadLogo(${t.id},this)"></span>
        ${t.logo ? `<button class="sm" onclick="removeLogo(${t.id})">Clear</button>` : ''}<button class="x sm" onclick="delTeam(${t.id})">Remove</button></div>` : ''}</div>`; }).join('') + '</div>';
}

function playersList() {
  const q = pq.toLowerCase(), ps = S.players.filter(p => (pteam === 'all' || p.team_id == pteam) && p.name.toLowerCase().includes(q));
  return panel('', `<div class="scroll"><table><thead><tr><th>#</th><th class="n">Player</th><th class="n">Club</th><th>Pos</th><th>Goals</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>` +
    (ps.map((p, i) => `<tr><td>${i + 1}</td><td class="n">${esc(p.name)}</td><td class="n">${team(p.team, 22)}</td><td>${esc(p.pos)}</td><td class="pts">${p.goals}</td>${isAdmin() ? `<td><button class="x sm" onclick="delPlayer(${p.id})">Remove</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="6" class="mu">No players found.</td></tr>') + '</tbody></table></div>');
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
  const ms = curMatches().filter(m => m.played), T = {};
  S.teams.forEach(t => T[t.id] = { name: t.name, p: 0, gf: 0, ga: 0 });
  ms.forEach(m => { const a = T[m.home], b = T[m.away]; if (!a || !b) return; a.p++; b.p++; a.gf += m.hg; a.ga += m.ag; b.gf += m.ag; b.ga += m.hg; });
  const L = Object.values(T), att = [...L].sort((a, b) => b.gf - a.gf).slice(0, 5), def = L.filter(t => t.p).sort((a, b) => a.ga - b.ga).slice(0, 5);
  const li = (t, v) => `<div class="rank"><span class="no"></span>${team(t.name, 24)}<span class="g">${v}</span></div>`;
  return head('Numbers', 'Stats', isKO() ? 'Cup matches only.' : 'League matches only.') + `<div class="cols">
    ${panel('Top scorers', S.scorers.map((s, i) => `<div class="rank"><span class="no">${i + 1}</span><div>${esc(s.name)}<br><span class="mu">${esc(s.team)}</span></div><span class="g">${s.goals}</span></div>`).join('') || '<p class="mu">No goals logged yet.</p>')}
    <div>${panel('Best attacks', att.map(t => li(t, t.gf)).join(''))}${panel('Best defences', def.map(t => li(t, t.ga)).join('') || '<p class="mu">No results yet.</p>')}</div></div>`;
}

function competitionPage() {
  const f = S.settings.format, opt = (k, t, d) => `<div class="opt ${f === k ? 'on' : ''}" onclick="setFormat('${k}')"><h3>${t}</h3><p>${d}</p></div>`;
  return head('Admin', 'Competition', 'Name, format and fixtures.') +
    panel('Name', `<div class="row"><input id="cn" value="${esc(S.settings.name)}" maxlength="60" style="min-width:260px"><button class="pri" onclick="saveName()">Save</button></div>`) +
    panel('Format', `<div class="fmtgrid">${opt('league', 'League', 'Everyone plays everyone. Points decide the table.')}${opt('knockout', 'Knockout cup', 'Single elimination bracket. Lose and you are out.')}</div>
      <p class="mu" style="margin:12px 0 0">Each format keeps its own fixtures, so switching never deletes the other one.</p>`) +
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
  const items = [['overview', 'Overview'], ['table', isKO() ? 'Bracket' : 'Table'], ['fixtures', 'Fixtures'], ['teams', 'Teams'], ['players', 'Players'], ['stats', 'Stats']];
  if (isAdmin()) items.push(['competition', 'Competition'], ['users', 'Users']);
  $('#cname').textContent = S.settings.name;
  $('#nav').innerHTML = items.map(([k, l]) => `<button class="${k === page ? 'on' : ''}" onclick="go('${k}')">${l}</button>`).join('');
  $('#me').innerHTML = `<div class="who">${esc(me.name)}<small>${esc(me.role)}</small></div><button class="sm" onclick="logout()">Sign out</button>`;
  const pages = { overview, table: isKO() ? bracketPage : standingsPage, fixtures: fixturesPage, teams: teamsPage, players: playersPage, stats: statsPage, competition: competitionPage, users: usersPage };
  $('#v').innerHTML = (pages[page] || overview)();
}

/* ===================== Boot ===================== */
(async () => {
  try {
    const s = await api('/auth/status');
    if (s.user) { me = s.user; await enter(); } else showLogin(s.needsSetup);
  } catch (e) { $('#login').hidden = false; $('#login').innerHTML = '<div class="lform"><div>Could not reach the server: ' + esc(e.message) + '</div></div>'; }
})();