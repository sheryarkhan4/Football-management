/* ===================== Extra features: team & player pages, seasons, live board, new posters, PWA ===================== */
let viewId = null, liveIdx = 0, liveTimer = null, refreshTimer = null, installEvt = null;

const openTeam = id => { viewId = id; go('team'); };
const openPlayer = id => { viewId = id; go('player'); };
async function openSeason(id) {
  try { if (!S.seasonCache[id]) S.seasonCache[id] = await api('/seasons/' + id); viewId = id; go('season'); }
  catch (e) { toast(e.message, true); }
}
const plink = p => `<a class="lnk" onclick="openPlayer(${p.id})">${esc(p.name)}</a>`;
const avatar = (p, size) => p.has_photo
  ? `<img class="crest ph" style="--s:${size}px" src="/api/players/${p.id}/photo?v=${p.photo_v}" alt="">` : crest(p.name, size);
const stageLabel = m => m.stage === 'ko' ? (() => { const d = koRounds() - m.round; return d === 0 ? 'Final' : d === 1 ? 'Semi-final' : d === 2 ? 'Quarter-final' : 'Round of ' + 2 ** (d + 1); })() : 'Matchday ' + m.round;
const fig = (n, l) => `<div class="fig"><b>${n}</b><span>${l}</span></div>`;

/* ---------- player photos ---------- */
function resizePhoto(file, size = 240) {
  return new Promise((ok, no) => {
    if (!/^image\//.test(file.type)) return no(new Error('Choose an image file'));
    const fr = new FileReader();
    fr.onerror = () => no(new Error('Could not read the file'));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => no(new Error('That file is not a valid image'));
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = c.height = size; const x = c.getContext('2d');
        const k = Math.max(size / img.width, size / img.height), w = img.width * k, h = img.height * k;   // fill the square
        x.fillStyle = '#0e1a33'; x.fillRect(0, 0, size, size); x.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        ok(c.toDataURL('image/jpeg', 0.86));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
const uploadPhoto = (id, input) => { const f = input.files[0]; if (f) act(async () => api(`/players/${id}/photo`, 'PUT', { photo: await resizePhoto(f) }), 'Photo updated'); };
const removePhoto = id => act(() => api(`/players/${id}/photo`, 'PUT', { photo: null }), 'Photo removed');


/* ---------- circle-crop for logos ---------- */
/* Finds the round emblem inside the picture, trims the black/transparent margin around it,
   and returns a circular PNG (transparent outside the circle). */
function cropCircle(img, size = 160) {
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  const c0 = document.createElement('canvas'); c0.width = W; c0.height = H;
  const x0 = c0.getContext('2d'); x0.drawImage(img, 0, 0);
  const d = x0.getImageData(0, 0, W, H).data;
  const corners = [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1]].map(([cx, cy]) => { const i = (cy * W + cx) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; });
  const isBg = i => {                                     // transparent, near-black, or the same colour as a corner
    if (d[i + 3] < 24) return true;
    const r = d[i], g = d[i + 1], b = d[i + 2];
    if (Math.max(r, g, b) < 30) return true;
    return corners.some(k => k[3] >= 24 && Math.hypot(r - k[0], g - k[1], b - k[2]) < 36);
  };
  const colN = new Array(W).fill(0), rowN = new Array(H).fill(0);
  for (let y = 0; y < H; y++) for (let xx = 0; xx < W; xx++) if (!isBg((y * W + xx) * 4)) { colN[xx]++; rowN[y]++; }
  const first = a => a.findIndex(n => n >= 2), last = a => { for (let i = a.length - 1; i >= 0; i--) if (a[i] >= 2) return i; return -1; };
  let x1 = first(colN), x2 = last(colN), y1 = first(rowN), y2 = last(rowN);
  if (x1 < 0 || y1 < 0 || x2 <= x1 || y2 <= y1) { x1 = 0; y1 = 0; x2 = W - 1; y2 = H - 1; }   // nothing found: use the whole picture
  const side = Math.max(x2 - x1 + 1, y2 - y1 + 1) * 1.01, mx = (x1 + x2 + 1) / 2, my = (y1 + y2 + 1) / 2;
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d');
  x.beginPath(); x.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); x.closePath(); x.clip();
  x.drawImage(img, mx - side / 2, my - side / 2, side, side, 0, 0, size, size);
  return c.toDataURL('image/png');
}
const readImage = src => new Promise((ok, no) => { const i = new Image(); i.onerror = () => no(new Error('That file is not a valid image')); i.onload = () => ok(i); i.src = src; });
const fileData = f => new Promise((ok, no) => { const r = new FileReader(); r.onerror = () => no(new Error('Could not read the file')); r.onload = () => ok(r.result); r.readAsDataURL(f); });
const logoCircle = () => { try { return localStorage.getItem('logoCircle') !== '0'; } catch (e) { return true; } };
const setLogoCircle = on => { try { localStorage.setItem('logoCircle', on ? '1' : '0'); } catch (e) {} };
const circleToggle = () => `<label class="row mu" style="gap:6px"><input type="checkbox" ${logoCircle() ? 'checked' : ''} onchange="setLogoCircle(this.checked)"> Crop uploads to a circle</label>`;
async function prepLogo(file, size) {                      // used by every logo upload
  if (!logoCircle()) return resizeImage(file, size);
  if (!/^image\//.test(file.type)) throw new Error('Choose a PNG, JPG or WebP image');
  return cropCircle(await readImage(await fileData(file)), size);
}
const circleTeamLogo = id => act(async () => { const t = S.teams.find(z => z.id === id); await api(`/teams/${id}/logo`, 'PUT', { logo: cropCircle(await readImage(t.logo), 160) }); }, 'Logo cropped to a circle');
const circleCompLogo = () => act(async () => { await api('/settings', 'PUT', { logo: cropCircle(await readImage(S.settings.logo), 192) }); }, 'Logo cropped to a circle');

/* ---------- lineup (appearances) ---------- */
function lineupBlock(m) {
  const side = tid => {
    const t = S.teams.find(x => x.id === tid), ps = S.players.filter(p => p.team_id === tid);
    return `<div class="lu"><b>${esc(t ? t.name : '')}</b> <button class="sm" onclick="lineupAll(${m.id},${tid},true)">All</button><button class="sm" onclick="lineupAll(${m.id},${tid},false)">None</button>
      <div class="chips">${ps.map(p => `<label class="chip"><input type="checkbox" value="${p.id}" data-t="${tid}" ${(m.lineup || []).includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`).join('') || '<span class="mu">No players</span>'}</div></div>`;
  };
  return `<div class="ev" style="display:block"><div class="mu" style="margin-bottom:4px">Lineup: who played (counts as an appearance)</div><div id="lu${m.id}">${side(m.home)}${side(m.away)}</div><button class="pri sm" onclick="saveLineup(${m.id})">Save lineup</button></div>`;
}
const lineupAll = (id, tid, on) => document.querySelectorAll(`#lu${id} input[data-t="${tid}"]`).forEach(i => i.checked = on);
const saveLineup = id => act(() => api(`/matches/${id}/lineup`, 'PUT', { players: [...document.querySelectorAll(`#lu${id} input:checked`)].map(i => +i.value) }), 'Lineup saved');

/* ---------- team page ---------- */
function teamPage() {
  const t = S.teams.find(x => x.id === viewId);
  if (!t) return head('Club', 'Team not found');
  const pos = S.standings.findIndex(x => x.id === t.id) + 1, st = S.standings[pos - 1] || {};
  const squad = S.players.filter(p => p.team_id === t.id);
  const hist = S.matches.filter(m => !m.bye && (m.home === t.id || m.away === t.id));
  const rows = hist.map(m => {
    const home = m.home === t.id, opp = home ? m.an : m.hn, gf = home ? m.hg : m.ag, ga = home ? m.ag : m.hg;
    const w = !m.played ? '' : m.stage === 'ko' && m.winner ? (m.winner === t.id ? 'W' : 'L') : gf > ga ? 'W' : gf < ga ? 'L' : 'D';
    return `<div class="tk"><span class="mu" style="min-width:92px">${stageLabel(m)}</span>${w ? `<span class="f f${w}">${w}</span>` : '<span style="width:20px"></span>'}<span class="tn">${team(opp, 24)}</span>
      <span class="sc ${m.played ? '' : 'v'}">${m.played ? `${gf}–${ga}` : 'v'}</span><span class="mu" style="min-width:34px;text-align:right">${home ? 'H' : 'A'}</span></div>`;
  }).join('') || '<p class="mu">No matches yet.</p>';
  const srows = squad.map(p => `<tr><td class="n">${avatar(p, 24)} ${plink(p)}</td><td>${esc(p.pos)}</td><td>${p.apps}</td><td>${p.goals}</td><td>${p.yellow}</td><td>${p.red}</td></tr>`).join('');
  return `<div class="head">${crest(t.name, 150)}<div class="cn">${esc(S.settings.name)}</div><h1>${esc(t.name)}</h1>
    <p>${pos && st.p ? `Position ${pos} in the table` : 'Club profile'}</p>
    ${isAdmin() ? `<div class="hx"><span class="upl"><button class="sm">${t.logo ? 'Change logo' : 'Upload logo'}</button><input type="file" accept="image/png,image/jpeg,image/webp" onchange="uploadLogo(${t.id},this)"></span> ${t.logo ? `<button class="sm" onclick="circleTeamLogo(${t.id})">Crop to circle</button><button class="sm" onclick="removeLogo(${t.id})">Clear logo</button>` : ''}</div>` : ''}</div>
    <div class="figs f7">${fig(st.p || 0, 'MP')}${fig(st.w || 0, 'W')}${fig(st.d || 0, 'D')}${fig(st.l || 0, 'L')}${fig(st.gf || 0, 'G')}${fig(st.ga || 0, 'C')}${fig(st.pts || 0, 'PTS')}</div>
    <div class="cols" style="margin-top:14px"><div>${panel('Squad', `<div class="scroll"><table><thead><tr><th class="n">Player</th><th>Pos</th><th>Apps</th><th>Goals</th><th>YC</th><th>RC</th></tr></thead><tbody>${srows || '<tr><td colspan="6" class="mu">No players registered.</td></tr>'}</tbody></table></div>`)}</div>
    <div>${panel('Match history', rows)}</div></div>`;
}

/* ---------- player page ---------- */
function playerPage() {
  const p = S.players.find(x => x.id === viewId);
  if (!p) return head('Player', 'Player not found');
  const t = S.teams.find(x => x.id === p.team_id);
  const hist = S.matches.filter(m => !m.bye && ((m.lineup || []).includes(p.id) || m.goals.some(g => g.player_id === p.id) || m.cards.some(c => c.player_id === p.id)));
  const rows = hist.map(m => {
    const home = m.home === p.team_id, opp = home ? m.an : m.hn, gf = home ? m.hg : m.ag, ga = home ? m.ag : m.hg;
    const g = m.goals.filter(x => x.player_id === p.id).length, y = m.cards.filter(c => c.player_id === p.id && c.type === 'yellow').length, r = m.cards.filter(c => c.player_id === p.id && c.type === 'red').length;
    return `<div class="tk"><span class="mu" style="min-width:92px">${stageLabel(m)}</span><span class="tn">${team(opp, 24)}</span><span class="sc ${m.played ? '' : 'v'}">${m.played ? `${gf}–${ga}` : 'v'}</span>
      <span style="min-width:120px;text-align:right">${g ? `${g} goal${g > 1 ? 's' : ''}` : ''} ${y ? '<span class="cd yellow"></span>' : ''}${r ? '<span class="cd red"></span>' : ''}</span></div>`;
  }).join('') || '<p class="mu">No appearances recorded yet.</p>';
  return `<div class="head">${avatar(p, 150)}<div class="cn">${t ? `<a class="lnk" onclick="openTeam(${t.id})">${esc(t.name)}</a>` : ''}</div><h1>${esc(p.name)}</h1><p>${esc({ GK: 'Goalkeeper', DF: 'Defender', MF: 'Midfielder', FW: 'Forward' }[p.pos] || p.pos)}</p>
    ${isAdmin() ? `<div class="hx"><span class="upl"><button class="sm">${p.has_photo ? 'Change photo' : 'Upload photo'}</button><input type="file" accept="image/*" onchange="uploadPhoto(${p.id},this)"></span> ${p.has_photo ? `<button class="sm" onclick="removePhoto(${p.id})">Remove photo</button>` : ''}</div>` : ''}</div>
    <div class="figs f6">${fig(p.apps, 'Apps')}${fig(p.goals, 'Goals')}${fig(p.yellow, 'Yellow')}${fig(p.red, 'Red')}${fig(p.pos === 'GK' ? p.cs : (p.apps ? (p.goals / p.apps).toFixed(2) : '0.00'), p.pos === 'GK' ? 'Clean sheets' : 'Goals / app')}${fig(p.pos, 'Position')}</div>
    <div style="margin-top:14px">${panel('Match history', rows)}</div>`;
}

/* ---------- seasons ---------- */
function seasonsPage() {
  const tiles = S.seasons.map(s => `<div class="tile lk" onclick="openSeason(${s.id})">${crest(s.champion, 56)}
    <div><span class="mu">${s.format === 'knockout' ? 'Knockout cup' : 'League'} · ${esc(s.ended.slice(0, 10))}</span><h3>${esc(s.name)}</h3></div>
    <div class="mu">Champion<br><b style="color:#fff">${esc(s.champion || 'None')}</b></div><div class="mu">Golden Boot: ${esc(s.boot || '–')}<br>Golden Glove: ${esc(s.glove || '–')}</div></div>`).join('');
  return head('History', 'Seasons', 'Finished seasons are kept with their final table, champion and awards.') +
    (tiles ? `<div class="tiles">${tiles}</div>` : panel('', `<p class="mu">No seasons archived yet.${isAdmin() ? ' When a season ends, archive it on the Competition page.' : ''}</p>`));
}
function seasonPage() {
  const s = S.seasonCache[viewId];
  if (!s) return head('History', 'Season not found');
  const d = s.data, qn = 0;
  const table = d.standings.length ? panel('Final table', `<div class="scroll"><table><thead><tr><th></th><th class="n">Team</th><th>MP</th><th>W</th><th>D</th><th>L</th><th>G</th><th>C</th><th>PTS</th></tr></thead><tbody>${d.standings.map((t, i) =>
    `<tr class="${i === 0 ? 'q' : ''}"><td class="rk">${i + 1}.</td><td class="n">${team(t.name, 26)}</td><td>${t.p}</td><td>${t.w}</td><td>${t.d}</td><td>${t.l}</td><td>${t.gf}</td><td>${t.ga}</td><td class="pts">${t.pts}</td></tr>`).join('')}</tbody></table></div>`) : '';
  const rounds = [...new Set(d.matches.map(m => m.round))].sort((a, b) => a - b), R = Math.max(0, ...rounds);
  const rname = r => s.format === 'knockout' ? (R - r === 0 ? 'Final' : R - r === 1 ? 'Semi-finals' : R - r === 2 ? 'Quarter-finals' : 'Round of ' + 2 ** (R - r + 1)) : 'Matchday ' + r;
  const results = rounds.map(r => panel(rname(r), d.matches.filter(m => m.round === r && m.hn && m.an).map(m => `<div class="tk"><span class="tn r">${esc(m.hn)}</span>${crest(m.hn, 24)}<span class="sc ${m.played ? '' : 'v'}">${m.played ? `${m.hg}–${m.ag}${m.pen_h != null ? `<small>(${m.pen_h}–${m.pen_a}p)</small>` : ''}` : 'v'}</span>${crest(m.an, 24)}<span class="tn">${esc(m.an)}</span></div>`).join(''))).join('');
  const rk = (i, n, sub, v) => `<div class="rank"><span class="no">${i + 1}</span><div>${esc(n)}<br><span class="mu">${esc(sub)}</span></div><span class="g">${v}</span></div>`;
  return `<div class="head">${crest(s.champion, 120)}<div class="cn">${s.champion ? 'Champions' : 'Season archive'}</div><h1>${esc(s.champion || 'No champion')}</h1><p>${esc(s.name)} · ${s.format === 'knockout' ? 'Knockout cup' : 'League'} · ended ${esc(s.ended.slice(0, 10))}</p>
    <div class="hx row" style="justify-content:center"><button class="pri sm" onclick="sharePost2('champion','${s.id}')">Champion poster</button><button class="sm" onclick="sharePost2('awards','${s.id}')">Awards poster</button><button class="sm" onclick="go('seasons')">All seasons</button>${isAdmin() ? `<button class="x sm" onclick="delSeason(${s.id})">Delete</button>` : ''}</div></div>
    ${table}<div class="g2">${panel('Top scorers', d.scorers.slice(0, 8).map((x, i) => rk(i, x.name, x.team, x.goals)).join('') || '<p class="mu">No goals logged.</p>')}${panel('Keeper clean sheets', d.cs.slice(0, 8).map((x, i) => rk(i, x.name, x.team, x.n)).join('') || '<p class="mu">No clean sheets.</p>')}</div>
    <div style="margin-top:12px">${results}</div>`;
}
const sharePost2 = (type, season) => { share.type = type; share.season = season; go('share'); };
const setTiebreak = v => act(() => api('/settings', 'PUT', { tiebreak: v }), 'Tiebreaker saved');
const archiveSeason = () => {
  const n = $('#sn').value.trim(); if (!n) return toast('Enter the next season name', true);
  if (confirm('Archive this season and clear all fixtures and results?')) act(async () => { await api('/seasons/archive', 'POST', { next_name: n, keep_teams: $('#sk').checked }); page = 'seasons'; }, 'Season archived');
};
const delSeason = id => confirm('Delete this archived season permanently?') && act(async () => { await api('/seasons/' + id, 'DELETE'); delete S.seasonCache[id]; page = 'seasons'; }, 'Season deleted');
function compExtras() {
  const tb = S.settings.tiebreak || 'h2h';
  return panel('Table tiebreaker', `<select onchange="setTiebreak(this.value)"><option value="h2h" ${tb === 'h2h' ? 'selected' : ''}>Head-to-head first, then goal difference</option><option value="gd" ${tb === 'gd' ? 'selected' : ''}>Goal difference first</option></select>
    <p class="mu" style="margin:10px 0 0">When teams are level on points, head-to-head looks only at the matches between those teams.</p>`) +
    panel('End of season', `<p class="mu" style="margin-top:0">Saves the final table, champion and awards to the Seasons page, then clears fixtures and results for a fresh start.</p>
      <div class="row"><input id="sn" placeholder="Next season name" maxlength="60" style="min-width:260px"><label class="row mu" style="gap:6px"><input type="checkbox" id="sk" checked> Keep teams and players</label><button class="pri" onclick="archiveSeason()">Archive season</button></div>`);
}

/* ---------- live scoreboard ---------- */
const goFull = () => { const e = document.documentElement; if (e.requestFullscreen) e.requestFullscreen().catch(() => {}); };
function liveTable() {
  const qn = +S.settings.qualify || 0;
  return `<table><thead><tr><th></th><th class="n">Team</th><th>MP</th><th>W</th><th>D</th><th>L</th><th>G</th><th>C</th><th>PTS</th></tr></thead><tbody>${S.standings.map((t, i) =>
    `<tr class="${i < qn ? 'q' : ''}"><td class="rk">${i + 1}.</td><td class="n">${team(t.name, 30)}</td><td>${t.p}</td><td>${t.w}</td><td>${t.d}</td><td>${t.l}</td><td>${t.gf}</td><td>${t.ga}</td><td class="pts">${t.pts}</td></tr>`).join('')}</tbody></table>`;
}
function livePage() {
  setTimeout(() => { const e = $('#lv'); if (e) e.style.zoom = Math.max(1, Math.min(2.6, window.innerWidth / 1000)); }, 0);
  const slides = isKO() ? ['bracket', 'results', 'fixtures', 'scorers'] : ['table', 'results', 'fixtures', 'scorers'], k = slides[liveIdx % slides.length];
  const ms = curMatches(), none = '<p class="mu">Nothing to show yet.</p>';
  const body = {
    table: liveTable, bracket: bracket,
    results: () => ms.filter(m => m.played).sort((a, b) => b.round - a.round || b.id - a.id).slice(0, 8).map(tick).join('') || none,
    fixtures: () => ms.filter(m => !m.played && m.hn && m.an).slice(0, 8).map(tick).join('') || none,
    scorers: () => S.scorers.slice(0, 8).map((s, i) => `<div class="rank"><span class="no">${i + 1}</span><div>${esc(s.name)}<br><span class="mu">${esc(s.team)}</span></div><span class="g">${s.goals}</span></div>`).join('') || none
  }[k]();
  const title = { table: 'Standings', bracket: 'Bracket', results: 'Latest results', fixtures: 'Next fixtures', scorers: 'Top scorers' }[k];
  return `<div class="lv" id="lv"><div class="lvh">${compLogo(54)}<div><div class="cn">${esc(S.settings.name)}</div><h1>${title}</h1></div>
    <div class="lvc"><button class="sm" onclick="goFull()">Fullscreen</button><button class="sm" onclick="go('overview')">Exit</button></div></div>
    <div class="lvb">${body}</div><div class="lvf">${slides.map((_, i) => `<i class="${i === liveIdx % slides.length ? 'on' : ''}"></i>`).join('')}<span class="mu">Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div></div>`;
}
function onPageChange() {
  document.body.classList.toggle('live', page === 'live');
  if (page === 'live' && !liveTimer) {
    liveTimer = setInterval(() => { liveIdx++; if (page === 'live') render(); }, 12000);          // rotate slides
    refreshTimer = setInterval(() => { if (page === 'live') load().catch(() => {}); }, 15000);      // pick up new results
  } else if (page !== 'live' && liveTimer) { clearInterval(liveTimer); clearInterval(refreshTimer); liveTimer = refreshTimer = null; }
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && page === 'live') go('overview'); });

/* ---------- install as an app (PWA) ---------- */
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (me) render(); });
window.addEventListener('appinstalled', () => { installEvt = null; if (me) render(); });
const installApp = async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch (e) {} installEvt = null; render(); };
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

/* ---------- poster data: current or archived season ---------- */
function latestRound() {
  const ms = curMatches(), pl = ms.filter(m => m.played).map(m => m.round);
  return pl.length ? Math.max(...pl) : (ms.length ? Math.min(...ms.map(m => m.round)) : 1);
}
function currentChampion() {
  if (isKO()) {
    const f = S.matches.find(m => m.stage === 'ko' && m.round === koRounds() && m.slot === 0);
    if (f && f.winner) { const h = f.winner === f.home; return { name: h ? f.hn : f.an, complete: true, info: { final: { opp: h ? f.an : f.hn, gf: h ? f.hg : f.ag, ga: h ? f.ag : f.hg, pens: f.pen_h != null ? (h ? [f.pen_h, f.pen_a] : [f.pen_a, f.pen_h]) : null } } }; }
    return { name: null, complete: false, info: null };
  }
  const top = S.standings[0], lm = S.matches.filter(m => m.stage === 'league');
  return top && top.p ? { name: top.name, complete: lm.length > 0 && lm.every(m => m.played), info: { row: top } } : { name: null, complete: false, info: null };
}
async function seasonView(sel) {
  if (sel && sel !== 'current') {
    try { if (!S.seasonCache[sel]) S.seasonCache[sel] = await api('/seasons/' + sel); } catch (e) {}
    const s = S.seasonCache[sel];
    if (s) return { name: s.name, champion: s.champion, info: s.data.info, boot: s.data.scorers[0] || null, glove: s.data.cs[0] || null, complete: true };
  }
  const ch = currentChampion();
  return { name: S.settings.name, champion: ch.name, info: ch.info, boot: S.scorers[0] || null, glove: S.cs[0] || null, complete: ch.complete };
}
async function preloadExtras(imgs, sv) {
  await Promise.all([sv.boot, sv.glove].map(async w => {
    const p = w && S.players.find(x => x.id === w.id);
    if (p && p.has_photo) imgs['p' + p.id] = await loadImg(`/api/players/${p.id}/photo?v=${p.photo_v}`);
  }));
}
const headerName = sv => (['champion', 'awards'].includes(share.type) ? sv.name : S.settings.name) || '';
const posterTitle = () => ({ standings: 'Standings', scorers: 'Top scorers', cleansheets: 'Clean sheets', yellow: 'Yellow cards', red: 'Red cards', results: 'Results', fixtures: 'Fixtures', bracket: 'Bracket', champion: 'Champions', awards: 'Awards' }[share.type] ||
  (share.type === 'matchday' ? roundName(share.round ?? latestRound()) : ''));
function shareExtras() {
  const o = (v, label, cur) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(label)}</option>`;
  if (share.type === 'matchday') { const cur = share.round ?? latestRound(); return `<select onchange="share.round=+this.value;drawPoster()">${[...new Set(curMatches().map(m => m.round))].sort((a, b) => a - b).map(r => o(r, roundName(r), cur)).join('')}</select>`; }
  if (share.type === 'champion' || share.type === 'awards') return `<select onchange="share.season=this.value;drawPoster()">${o('current', 'Current season', share.season)}${S.seasons.map(s => o(s.id, s.name + ' (archived)', share.season)).join('')}</select>`;
  return '';
}

/* ---------- new poster bodies ---------- */
const GOLD = '#ffd23f';
function bodyMatchday(c, imgs, W, y0, y1, P, land) {
  const round = share.round ?? latestRound(), ms = curMatches().filter(m => m.round === round).sort((a, b) => (a.slot || 0) - (b.slot || 0) || a.id - b.id);
  if (!ms.length) { txt(c, 'No matches in this round', W / 2, (y0 + y1) / 2, 34, { align: 'center', color: '#a7bbea' }); return; }
  const tbl = !isKO(), lab = land ? 22 : 36, minH = land ? 24 : 36, avail = y1 - y0 - lab * (tbl ? 2 : 1) - (tbl ? 14 : 0);
  let N = tbl ? S.standings.length : 0, r = Math.min(66, avail / ((ms.length + (tbl ? N + 1 : 0)) * 1.16));
  if (r < minH) { r = minH; if (tbl) N = Math.max(3, Math.floor(avail / (r * 1.16)) - ms.length - 1); }
  const lay = n => ({ r, gap: r * .16, n });
  let y = y0;
  txt(c, 'RESULTS', P, y + lab / 2, lab * .5, { weight: 800, style: 'italic', color: '#8bb9ff' }); y += lab;
  y = bodyMatches(c, imgs, W, y, y1, P, land, ms, !ms.some(m => m.played), lay(ms.length));
  if (tbl) { y += 14; txt(c, 'TABLE', P, y + lab / 2, lab * .5, { weight: 800, style: 'italic', color: '#8bb9ff' }); y += lab; bodyStandings(c, imgs, W, y, y1, P, land, lay(N + 1)); }
}
function bodyChampion(c, imgs, W, y0, y1, P, land, sv) {
  const cx = W / 2, avail = y1 - y0;
  if (!sv.champion) { txt(c, 'No champion yet', cx, y0 + avail / 2, 40, { align: 'center', color: '#a7bbea' }); return; }
  const R = Math.min(avail * (land ? .3 : .27), W * .22), cy = y0 + R * 1.2;
  const g = c.createRadialGradient(cx, cy, R * .4, cx, cy, R * 2); g.addColorStop(0, 'rgba(255,210,63,.5)'); g.addColorStop(1, 'rgba(255,210,63,0)'); c.fillStyle = g; c.fillRect(0, cy - R * 2, W, R * 4);
  c.beginPath(); c.arc(cx, cy, R * 1.1, 0, 7); c.fillStyle = 'rgba(5,11,36,.6)'; c.fill(); c.lineWidth = Math.max(4, R * .04); c.strokeStyle = GOLD; c.stroke();
  drawCrest(c, imgs, sv.champion, cx, cy, R);
  let y = cy + R * 1.1 + (land ? 28 : 62);
  txt(c, sv.champion.toUpperCase(), cx, y, Math.min(100, R * .55), { align: 'center', weight: 800, style: 'italic', max: W - 2 * P });
  y += Math.min(100, R * .55) * .75;
  const i = sv.info || {};
  const sub = i.final ? `BEAT ${i.final.opp.toUpperCase()} ${i.final.gf}–${i.final.ga}${i.final.pens ? ` (${i.final.pens[0]}–${i.final.pens[1]} ON PENALTIES)` : ''}` : i.row ? `${i.row.pts} POINTS` : '';
  if (sub) txt(c, sub, cx, y + 10, land ? 18 : 30, { align: 'center', color: '#a7bbea', max: W - 2 * P });
  if (!sv.complete) txt(c, 'SEASON NOT FINISHED YET', cx, y + (land ? 34 : 62), land ? 14 : 22, { align: 'center', color: GOLD, max: W - 2 * P });
  if (i.row && !land) {
    const items = [['MP', i.row.p], ['W', i.row.w], ['D', i.row.d], ['L', i.row.l], ['G', i.row.gf], ['C', i.row.ga], ['PTS', i.row.pts]], gap = 12, w = (W - 2 * P - gap * 6) / 7, h = Math.min(120, y1 - (y + 90) - 10);
    if (h > 60) items.forEach(([l, v], k) => { const x = P + k * (w + gap), ty = y1 - h - 6; pill(c, x, ty, w, h, 18, k === 6 ? 'rgba(77,141,255,.7)' : ROW); txt(c, v, x + w / 2, ty + h * .42, h * .42, { align: 'center', weight: 800, style: 'italic' }); txt(c, l, x + w / 2, ty + h * .8, h * .17, { align: 'center', color: '#a7bbea', weight: 700 }); });
  }
}
function bodyAwards(c, imgs, W, y0, y1, P, land, sv) {
  const defs = [{ label: 'GOLDEN BOOT', w: sv.boot, val: sv.boot && `${sv.boot.goals} ${sv.boot.goals === 1 ? 'GOAL' : 'GOALS'}` },
                { label: 'GOLDEN GLOVE', w: sv.glove, val: sv.glove && `${sv.glove.n} CLEAN ${sv.glove.n === 1 ? 'SHEET' : 'SHEETS'}` }];
  const gap = 22, avail = y1 - y0, cw = land ? (W - 2 * P - gap) / 2 : W - 2 * P, ch = land ? avail : Math.min(360, (avail - gap) / 2);
  defs.forEach((d, i) => {
    const x = land ? P + i * (cw + gap) : P, y = land ? y0 : y0 + i * (ch + gap), R = ch * (land ? .2 : .3), ax = x + (land ? cw / 2 : ch * .5), ay = land ? y + ch * .28 : y + ch / 2;
    pill(c, x, y, cw, ch, 26, ROW); c.lineWidth = 3; c.strokeStyle = GOLD; c.beginPath(); c.roundRect ? c.roundRect(x, y, cw, ch, 26) : c.rect(x, y, cw, ch); c.stroke();
    if (!d.w) { txt(c, d.label, x + cw / 2, y + ch * .4, ch * .1, { align: 'center', color: GOLD }); txt(c, 'Not awarded yet', x + cw / 2, y + ch * .62, ch * .09, { align: 'center', color: '#a7bbea' }); return; }
    const ph = imgs['p' + d.w.id];
    if (ph) { c.save(); c.beginPath(); c.arc(ax, ay, R, 0, 7); c.clip(); const k = Math.max(2 * R / ph.width, 2 * R / ph.height); c.drawImage(ph, ax - ph.width * k / 2, ay - ph.height * k / 2, ph.width * k, ph.height * k); c.restore(); c.beginPath(); c.arc(ax, ay, R, 0, 7); c.lineWidth = 5; c.strokeStyle = GOLD; c.stroke(); }
    else drawCrest(c, imgs, d.w.team || d.w.name, ax, ay, R);
    const tx = land ? x + cw / 2 : x + ch * .98, al = land ? 'center' : 'left', mx = land ? cw - 40 : cw - ch * .98 - 30, ty = land ? y + ch * .66 : y;
    const rows = land ? [ch * .58, ch * .7, ch * .8, ch * .9] : [ch * .2, ch * .42, ch * .6, ch * .8];
    txt(c, d.label, tx, land ? y + rows[0] : y + rows[0], ch * (land ? .06 : .075), { align: al, color: GOLD, weight: 800, max: mx });
    txt(c, d.w.name, tx, y + rows[1], ch * (land ? .09 : .13), { align: al, weight: 800, style: 'italic', max: mx });
    txt(c, d.w.team, tx, y + rows[2], ch * (land ? .06 : .08), { align: al, color: '#a7bbea', weight: 500, max: mx });
    txt(c, d.val, tx, y + rows[3], ch * (land ? .08 : .11), { align: al, color: GOLD, weight: 800, style: 'italic', max: mx });
  });
}