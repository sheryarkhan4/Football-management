const express = require('express');
const crypto = require('crypto');
const db = require('./db');

const app = express();
app.set('trust proxy', 1);                      // correct HTTPS detection behind a host's proxy
app.use(express.json({ limit: '600kb' }));
app.use(express.static('public'));
app.get('/healthz', (req, res) => res.send('ok'));

// ================= Auth helpers =================
const DAY = 24 * 3600 * 1000, SESSION_DAYS = 7;
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
const checkPw = (pw, stored) => {
  const [salt, hex] = stored.split(':');
  const a = Buffer.from(hex, 'hex'), b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const setCookie = (res, token, maxAgeSec) =>
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}` + (res.req.secure ? '; Secure' : ''));
const publicUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role });

function sessionUser(req) {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)sid=([a-f0-9]+)/);
  if (!m) return null;
  return db.prepare(`SELECT u.id,u.username,u.name,u.role FROM sessions s
    JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?`).get(m[1], Date.now()) || null;
}
function startSession(res, userId) {
  db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(token, userId, Date.now() + SESSION_DAYS * DAY);
  setCookie(res, token, SESSION_DAYS * 86400);
}

// simple brute-force limiter: 8 failed attempts per IP per 10 minutes
const fails = new Map();
const limited = ip => { const f = fails.get(ip); return f && f.n >= 8 && Date.now() < f.until; };
const noteFail = ip => { const f = fails.get(ip); const now = Date.now();
  fails.set(ip, !f || now > f.until ? { n: 1, until: now + 600000 } : { n: f.n + 1, until: f.until }); };

app.use('/api', (req, res, next) => { req.user = sessionUser(req); next(); });
const need = (req, res, next) => req.user ? next() : res.status(401).json({ error: 'Please sign in' });
const admin = (req, res, next) => !req.user ? res.status(401).json({ error: 'Please sign in' })
  : req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admin access required' });
const h = fn => (req, res) => {
  try { res.json(fn(req) ?? { ok: true }); }
  catch (e) { res.status(400).json({ error: e.message.includes('UNIQUE') ? 'Already exists' : e.message }); }
};
const adminCount = () => db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c;

// ================= Auth routes =================
app.get('/api/auth/status', (req, res) => res.json({
  needsSetup: db.prepare('SELECT COUNT(*) c FROM users').get().c === 0,
  user: req.user ? publicUser(req.user) : null }));

app.post('/api/auth/register', (req, res) => {
  const username = String(req.body.username || '').trim(), password = String(req.body.password || '');
  const name = String(req.body.name || '').trim() || username;
  if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(username))
    return res.status(400).json({ error: 'Username: 3–30 letters, numbers, . _ -' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  try {
    const first = db.prepare('SELECT COUNT(*) c FROM users').get().c === 0;   // first account = admin
    const id = Number(db.prepare('INSERT INTO users(username,name,pass,role) VALUES(?,?,?,?)')
      .run(username, name, hashPw(password), first ? 'admin' : 'viewer').lastInsertRowid);
    startSession(res, id);
    res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id)) });
  } catch (e) {
    res.status(400).json({ error: e.message.includes('UNIQUE') ? 'That username is taken' : e.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  if (limited(req.ip)) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(req.body.username || '').trim());
  if (!u || !checkPw(String(req.body.password || ''), u.pass)) {
    noteFail(req.ip);
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  fails.delete(req.ip);
  startSession(res, u.id);
  res.json({ user: publicUser(u) });
});

app.post('/api/auth/logout', (req, res) => {
  const m = (req.headers.cookie || '').match(/(?:^|;\s*)sid=([a-f0-9]+)/);
  if (m) db.prepare('DELETE FROM sessions WHERE token=?').run(m[1]);
  setCookie(res, '', 0);
  res.json({ ok: true });
});

// ================= User management (admin) =================
app.get('/api/users', admin, h(() => db.prepare('SELECT id,username,name,role,created FROM users ORDER BY id').all()));
app.put('/api/users/:id/role', admin, h(req => {
  const role = req.body.role;
  if (!['admin', 'viewer'].includes(role)) throw new Error('Invalid role');
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) throw new Error('User not found');
  if (u.role === 'admin' && role !== 'admin' && adminCount() <= 1) throw new Error('At least one admin is required');
  db.prepare('UPDATE users SET role=? WHERE id=?').run(role, u.id);
}));
app.delete('/api/users/:id', admin, h(req => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) throw new Error('User not found');
  if (u.id === req.user.id) throw new Error('You cannot delete your own account');
  if (u.role === 'admin' && adminCount() <= 1) throw new Error('At least one admin is required');
  db.prepare('DELETE FROM users WHERE id=?').run(u.id);
}));

// ================= Competition settings =================
const DATAURL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const getSettings = () => Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(r => [r.key, r.value]));
app.get('/api/settings', need, h(() => getSettings()));
app.put('/api/settings', admin, h(req => {
  const up = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  if (req.body.name !== undefined) {
    const n = String(req.body.name).trim().slice(0, 60);
    if (!n) throw new Error('Name required');
    up.run('name', n);
  }
  if (req.body.format !== undefined) {
    if (!['league', 'knockout'].includes(req.body.format)) throw new Error('Invalid format');
    up.run('format', req.body.format);
  }
  if (req.body.tiebreak !== undefined) {
    if (!['h2h', 'gd'].includes(req.body.tiebreak)) throw new Error('Invalid tiebreaker');
    up.run('tiebreak', req.body.tiebreak);
  }
  for (const [k, max] of [['tagline', 120], ['note', 160]])
    if (req.body[k] !== undefined) up.run(k, String(req.body[k]).trim().slice(0, max));
  if (req.body.qualify !== undefined)
    up.run('qualify', String(Math.min(32, Math.max(0, parseInt(req.body.qualify, 10) || 0))));
  if (req.body.logo !== undefined) {
    const l = req.body.logo;
    if (l !== '' && !(typeof l === 'string' && l.length < 350000 && DATAURL.test(l))) throw new Error('Invalid image (use PNG, JPG or WebP)');
    up.run('logo', l);
  }
}));

// ================= Teams =================
app.get('/api/teams', need, h(() => db.prepare('SELECT * FROM teams ORDER BY name').all()));
app.post('/api/teams', admin, h(req => {
  const name = (req.body.name || '').trim();
  if (!name) throw new Error('Name required');
  return { id: Number(db.prepare('INSERT INTO teams(name) VALUES(?)').run(name).lastInsertRowid) };
}));
app.put('/api/teams/:id/logo', admin, h(req => {
  const logo = req.body.logo;
  if (!(logo === null || (typeof logo === 'string' && logo.length < 350000 && DATAURL.test(logo)))) throw new Error('Invalid image (use PNG, JPG or WebP)');
  db.prepare('UPDATE teams SET logo=? WHERE id=?').run(logo, req.params.id);
}));
app.delete('/api/teams/:id', admin, h(req => { db.prepare('DELETE FROM teams WHERE id=?').run(req.params.id); }));

// ================= Players (stats, photos) =================
function cleanSheetTally() {
  const players = Object.fromEntries(db.prepare('SELECT id,pos,team_id FROM players').all().map(p => [p.id, p]));
  const gks = {}; Object.values(players).filter(p => p.pos === 'GK').forEach(p => (gks[p.team_id] ||= []).push(p));
  const tally = {};
  allMatches().filter(m => m.played && !m.bye && m.hg != null && m.ag != null).forEach(m => {
    [[m.home, m.hk, m.ag], [m.away, m.ak, m.hg]].forEach(([team, chosen, conceded]) => {
      if (conceded !== 0) return;
      const inLine = (m.lineup || []).map(id => players[id]).filter(p => p && p.team_id === team && p.pos === 'GK');
      const all = gks[team] || [];
      const k = chosen ? players[chosen] : inLine.length === 1 ? inLine[0] : all.length === 1 ? all[0] : null;
      if (k) tally[k.id] = (tally[k.id] || 0) + 1;
    });
  });
  return tally;
}
function playerStats() {
  const R = {}, get = id => (R[id] ||= { goals: 0, yellow: 0, red: 0, apps: 0, cs: 0 });
  db.prepare('SELECT player_id id, COUNT(*) n FROM goals GROUP BY player_id').all().forEach(r => get(r.id).goals = r.n);
  db.prepare("SELECT player_id id, SUM(type='yellow') y, SUM(type='red') r FROM cards GROUP BY player_id").all().forEach(r => { get(r.id).yellow = r.y; get(r.id).red = r.r; });
  db.prepare(`SELECT x.player_id id, COUNT(DISTINCT x.match_id) n FROM
    (SELECT match_id, player_id FROM appearances UNION SELECT match_id, player_id FROM goals UNION SELECT match_id, player_id FROM cards) x
    JOIN matches m ON m.id=x.match_id AND m.played=1 GROUP BY x.player_id`).all().forEach(r => get(r.id).apps = r.n);
  Object.entries(cleanSheetTally()).forEach(([id, n]) => get(+id).cs = n);
  return R;
}
app.get('/api/players', need, h(() => {
  const st = playerStats();
  return db.prepare(`SELECT p.id, p.name, p.pos, p.team_id, p.photo_v, (p.photo IS NOT NULL) has_photo, t.name team
    FROM players p JOIN teams t ON t.id=p.team_id ORDER BY t.name, p.name`).all()
    .map(p => ({ ...p, has_photo: !!p.has_photo, ...(st[p.id] || { goals: 0, yellow: 0, red: 0, apps: 0, cs: 0 }) }));
}));
app.post('/api/players', admin, h(req => {
  const { name, team_id, pos } = req.body;
  if (!name?.trim() || !team_id) throw new Error('Name and team required');
  return { id: Number(db.prepare('INSERT INTO players(name,pos,team_id) VALUES(?,?,?)').run(name.trim(), pos || 'MF', team_id).lastInsertRowid) };
}));
app.put('/api/players/:id/photo', admin, h(req => {
  const ph = req.body.photo;
  if (!(ph === null || (typeof ph === 'string' && ph.length < 350000 && DATAURL.test(ph)))) throw new Error('Invalid image (use PNG, JPG or WebP)');
  db.prepare('UPDATE players SET photo=?, photo_v=photo_v+1 WHERE id=?').run(ph, req.params.id);
}));
app.get('/api/players/:id/photo', need, (req, res) => {     // served as a real image; the URL carries a version for caching
  const r = db.prepare('SELECT photo FROM players WHERE id=?').get(req.params.id);
  const m = r && r.photo && /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(r.photo);
  if (!m) return res.status(404).end();
  res.set({ 'Content-Type': m[1], 'Cache-Control': 'private, max-age=31536000, immutable' }).send(Buffer.from(m[2], 'base64'));
});
app.delete('/api/players/:id', admin, h(req => { db.prepare('DELETE FROM players WHERE id=?').run(req.params.id); }));

// ================= Matches & knockout logic =================
const koRounds = () => db.prepare("SELECT MAX(round) r FROM matches WHERE stage='ko'").get().r || 0;
const isBye = m => m.stage === 'ko' && m.round === 1 && (m.home == null) !== (m.away == null);
function winnerOf(m) {
  if (m.stage !== 'ko') return null;
  if (isBye(m)) return m.home ?? m.away;
  if (m.home == null || m.away == null || !m.played || m.hg == null || m.ag == null) return null;
  if (m.hg !== m.ag) return m.hg > m.ag ? m.home : m.away;
  if (m.pen_h == null || m.pen_a == null || m.pen_h === m.pen_a) return null;
  return m.pen_h > m.pen_a ? m.home : m.away;
}
function settle(id) {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(id);
  if (!m || m.stage !== 'ko' || m.round >= koRounds()) return;
  const next = db.prepare("SELECT * FROM matches WHERE stage='ko' AND round=? AND slot=?").get(m.round + 1, m.slot >> 1);
  if (!next) return;
  const col = m.slot % 2 === 0 ? 'home' : 'away', w = winnerOf(m);
  if (next[col] === w) return;
  if (next.played) throw new Error('Clear the next round result first');
  db.prepare(`UPDATE matches SET ${col}=? WHERE id=?`).run(w, next.id);
}
function allMatches() {
  const ms = db.prepare(`SELECT m.*, h.name hn, a.name an FROM matches m
    LEFT JOIN teams h ON h.id=m.home LEFT JOIN teams a ON a.id=m.away
    ORDER BY m.round, COALESCE(m.slot,0), m.id`).all();
  const gs = db.prepare(`SELECT g.*, p.name pn FROM goals g JOIN players p ON p.id=g.player_id ORDER BY minute`).all();
  const cs = db.prepare(`SELECT c.*, p.name pn FROM cards c JOIN players p ON p.id=c.player_id ORDER BY minute`).all();
  const ap = db.prepare('SELECT match_id, player_id FROM appearances').all();
  ms.forEach(m => {
    m.goals = gs.filter(g => g.match_id === m.id); m.cards = cs.filter(c => c.match_id === m.id);
    m.lineup = ap.filter(a => a.match_id === m.id).map(a => a.player_id);
    m.winner = winnerOf(m); m.bye = isBye(m);
  });
  return ms;
}
app.get('/api/matches', need, h(allMatches));

function genLeague(ids, double) {
  let t = ids.slice(); if (t.length % 2) t.push(null);
  const n = t.length, list = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      const a = t[i], b = t[n - 1 - i];
      if (a && b) list.push({ round: r + 1, home: r % 2 ? b : a, away: r % 2 ? a : b });
    }
    t.splice(1, 0, t.pop());
  }
  if (double) list.push(...list.slice().map(m => ({ round: m.round + n - 1, home: m.away, away: m.home })));
  db.transaction(() => {
    db.prepare("DELETE FROM matches WHERE stage='league'").run();
    const ins = db.prepare("INSERT INTO matches(round,home,away,stage) VALUES(?,?,?,'league')");
    list.forEach(m => ins.run(m.round, m.home, m.away));
  })();
}
function genKnockout(ids, shuffle) {
  const t = ids.slice();
  if (shuffle) for (let i = t.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [t[i], t[j]] = [t[j], t[i]]; }
  let size = 2; while (size < t.length) size *= 2;
  let order = [1];
  while (order.length < size) { const n = order.length * 2 + 1; order = order.flatMap(x => [x, n - x]); }
  const R = Math.log2(size);
  db.transaction(() => {
    db.prepare("DELETE FROM matches WHERE stage='ko'").run();
    const ins = db.prepare("INSERT INTO matches(round,home,away,stage,slot,played) VALUES(?,?,?,'ko',?,?)");
    const byes = [];
    for (let r = 1; r <= R; r++) for (let s = 0; s < size / 2 ** r; s++) {
      let home = null, away = null, played = 0;
      if (r === 1) {
        home = t[order[2 * s] - 1] ?? null; away = t[order[2 * s + 1] - 1] ?? null;
        played = (home == null || away == null) ? 1 : 0;
      }
      const id = Number(ins.run(r, home, away, s, played).lastInsertRowid);
      if (played) byes.push(id);
    }
    byes.forEach(settle);
  })();
}
app.post('/api/fixtures/generate', admin, h(req => {
  const ids = db.prepare('SELECT id FROM teams ORDER BY id').all().map(t => t.id);
  if (ids.length < 2) throw new Error('Add at least two teams first');
  if (req.body.mode === 'knockout') genKnockout(ids, !!req.body.shuffle);
  else genLeague(ids, !!req.body.double);
}));

const numOrNull = v => (v === '' || v == null) ? null : Math.max(0, +v || 0);
app.put('/api/matches/:id', admin, h(req => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(req.params.id);
  if (!m) throw new Error('Match not found');
  const ko = m.stage === 'ko';
  if (ko && (m.home == null || m.away == null)) throw new Error('Waiting for the previous round');
  db.transaction(() => {
    if (req.body.hg == null && req.body.ag == null) {
      db.prepare('UPDATE matches SET hg=NULL, ag=NULL, pen_h=NULL, pen_a=NULL, played=0 WHERE id=?').run(m.id);
    } else {
      const a = numOrNull(req.body.hg) ?? 0, b = numOrNull(req.body.ag) ?? 0;
      let ph = null, pa = null;
      if (ko && a === b) {
        ph = numOrNull(req.body.pen_h); pa = numOrNull(req.body.pen_a);
        if (ph == null || pa == null || ph === pa) throw new Error('Drawn knockout tie: enter a penalty shoot-out score with a winner');
      }
      db.prepare('UPDATE matches SET hg=?, ag=?, pen_h=?, pen_a=?, played=1 WHERE id=?').run(a, b, ph, pa, m.id);
    }
    settle(m.id);
  })();
}));

app.post('/api/matches/:id/goals', admin, h(req => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(req.params.id);
  const p = db.prepare('SELECT * FROM players WHERE id=?').get(req.body.player_id);
  if (!m || !p) throw new Error('Match or player not found');
  if (p.team_id !== m.home && p.team_id !== m.away) throw new Error('Player is not in this match');
  db.transaction(() => {
    db.prepare('INSERT INTO goals(match_id,player_id,team_id,minute) VALUES(?,?,?,?)').run(m.id, p.id, p.team_id, +req.body.minute || 0);
    const col = p.team_id === m.home ? 'hg' : 'ag', other = col === 'hg' ? 'ag' : 'hg';
    db.prepare(`UPDATE matches SET ${col}=COALESCE(${col},0)+1, ${other}=COALESCE(${other},0), played=1 WHERE id=?`).run(m.id);
    settle(m.id);
  })();
}));
app.delete('/api/goals/:id', admin, h(req => {
  const g = db.prepare('SELECT g.*, m.home FROM goals g JOIN matches m ON m.id=g.match_id WHERE g.id=?').get(req.params.id);
  if (!g) throw new Error('Goal not found');
  const col = g.team_id === g.home ? 'hg' : 'ag';
  db.transaction(() => {
    db.prepare('DELETE FROM goals WHERE id=?').run(g.id);
    db.prepare(`UPDATE matches SET ${col}=MAX(0,COALESCE(${col},0)-1) WHERE id=?`).run(g.match_id);
    settle(g.match_id);
  })();
}));

app.post('/api/matches/:id/cards', admin, h(req => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(req.params.id);
  const p = db.prepare('SELECT * FROM players WHERE id=?').get(req.body.player_id);
  if (!m || !p) throw new Error('Match or player not found');
  if (p.team_id !== m.home && p.team_id !== m.away) throw new Error('Player is not in this match');
  if (!['yellow', 'red'].includes(req.body.type)) throw new Error('Card must be yellow or red');
  db.prepare('INSERT INTO cards(match_id,player_id,team_id,type,minute) VALUES(?,?,?,?,?)').run(m.id, p.id, p.team_id, req.body.type, +req.body.minute || 0);
}));
app.delete('/api/cards/:id', admin, h(req => { db.prepare('DELETE FROM cards WHERE id=?').run(req.params.id); }));

app.put('/api/matches/:id/keepers', admin, h(req => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(req.params.id);
  if (!m) throw new Error('Match not found');
  const pick = (id, team) => {
    if (id == null || id === '') return null;
    const p = db.prepare("SELECT * FROM players WHERE id=? AND pos='GK'").get(id);
    if (!p || p.team_id !== team) throw new Error('Choose a goalkeeper from that team');
    return p.id;
  };
  db.prepare('UPDATE matches SET hk=?, ak=? WHERE id=?').run(pick(req.body.hk, m.home), pick(req.body.ak, m.away), m.id);
}));

app.put('/api/matches/:id/lineup', admin, h(req => {              // who appeared in the match
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(req.params.id);
  if (!m) throw new Error('Match not found');
  const valid = new Set(db.prepare('SELECT id FROM players WHERE team_id IN (?,?)').all(m.home ?? -1, m.away ?? -1).map(p => p.id));
  const keep = [...new Set((req.body.players || []).map(Number))].filter(id => valid.has(id));
  db.transaction(() => {
    db.prepare('DELETE FROM appearances WHERE match_id=?').run(m.id);
    const ins = db.prepare('INSERT INTO appearances(match_id,player_id) VALUES(?,?)');
    keep.forEach(id => ins.run(m.id, id));
  })();
}));

// ================= Standings (league stage) with tiebreakers =================
function computeStandings() {
  const T = {};
  db.prepare('SELECT * FROM teams').all().forEach(t =>
    T[t.id] = { id: t.id, name: t.name, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] });
  const lm = allMatches().filter(m => m.played && m.stage === 'league' && T[m.home] && T[m.away]);
  lm.forEach(m => {
    const a = T[m.home], b = T[m.away];
    a.p++; b.p++; a.gf += m.hg; a.ga += m.ag; b.gf += m.ag; b.ga += m.hg;
    if (m.hg > m.ag) { a.w++; b.l++; a.pts += 3; a.form.push('W'); b.form.push('L'); }
    else if (m.hg < m.ag) { b.w++; a.l++; b.pts += 3; b.form.push('W'); a.form.push('L'); }
    else { a.d++; b.d++; a.pts++; b.pts++; a.form.push('D'); b.form.push('D'); }
  });
  let rows = Object.values(T);
  const overall = (x, y) => (y.gf - y.ga) - (x.gf - x.ga) || y.gf - x.gf || x.name.localeCompare(y.name);
  if ((getSettings().tiebreak || 'h2h') === 'gd') return rows.sort((x, y) => y.pts - x.pts || overall(x, y));
  rows.sort((x, y) => y.pts - x.pts);                       // head-to-head: look only at games between the tied teams
  const out = [];
  for (let i = 0; i < rows.length;) {
    let j = i; while (j < rows.length && rows[j].pts === rows[i].pts) j++;
    const grp = rows.slice(i, j);
    if (grp.length > 1) {
      const ids = new Set(grp.map(t => t.id)), H = {};
      grp.forEach(t => H[t.id] = { pts: 0, gf: 0, ga: 0 });
      lm.filter(m => ids.has(m.home) && ids.has(m.away)).forEach(m => {
        const a = H[m.home], b = H[m.away];
        a.gf += m.hg; a.ga += m.ag; b.gf += m.ag; b.ga += m.hg;
        if (m.hg > m.ag) a.pts += 3; else if (m.hg < m.ag) b.pts += 3; else { a.pts++; b.pts++; }
      });
      grp.sort((x, y) => H[y.id].pts - H[x.id].pts || (H[y.id].gf - H[y.id].ga) - (H[x.id].gf - H[x.id].ga) || H[y.id].gf - H[x.id].gf || overall(x, y));
    }
    out.push(...grp); i = j;
  }
  return out;
}
app.get('/api/standings', need, h(computeStandings));

// ================= Leaderboards =================
const scorerList = () => db.prepare(`
  SELECT p.id, p.name, t.name team, COUNT(*) goals FROM goals g
  JOIN players p ON p.id=g.player_id JOIN teams t ON t.id=p.team_id
  GROUP BY p.id ORDER BY goals DESC, p.name LIMIT 10`).all();
function csList() {
  const tally = cleanSheetTally(); if (!Object.keys(tally).length) return [];
  const ps = Object.fromEntries(db.prepare('SELECT p.id, p.name, t.name team FROM players p JOIN teams t ON t.id=p.team_id').all().map(p => [p.id, p]));
  return Object.entries(tally).map(([id, n]) => ({ id: +id, name: ps[id].name, team: ps[id].team, n }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}
app.get('/api/scorers', need, h(scorerList));
app.get('/api/cleansheets', need, h(csList));
app.get('/api/cards', need, h(() => db.prepare(`
  SELECT p.id, p.name, t.name team, SUM(c.type='yellow') yellow, SUM(c.type='red') red
  FROM cards c JOIN players p ON p.id=c.player_id JOIN teams t ON t.id=p.team_id GROUP BY p.id`).all()));

// ================= Seasons (archive) =================
function seasonSnapshot() {
  const fmt = getSettings().format === 'knockout' ? 'knockout' : 'league', stage = fmt === 'knockout' ? 'ko' : 'league';
  const ms = allMatches().filter(m => m.stage === stage);
  const tn = Object.fromEntries(db.prepare('SELECT id,name FROM teams').all().map(t => [t.id, t.name]));
  const st = computeStandings();
  let champion = null, info = null;
  if (fmt === 'knockout') {
    const R = Math.max(0, ...ms.map(m => m.round)), f = ms.find(m => m.round === R && m.slot === 0);
    if (f && f.winner) {
      const home = f.winner === f.home;
      champion = tn[f.winner];
      info = { final: { opp: home ? f.an : f.hn, gf: home ? f.hg : f.ag, ga: home ? f.ag : f.hg, pens: f.pen_h != null ? (home ? [f.pen_h, f.pen_a] : [f.pen_a, f.pen_h]) : null } };
    }
  } else if (st[0] && st[0].p) { champion = st[0].name; info = { row: st[0] }; }
  const scorers = scorerList(), cs = csList();
  return { fmt, champion, scorers, cs, data: {
    standings: fmt === 'league' ? st : [], info, scorers, cs, teams: Object.keys(tn).length,
    matches: ms.filter(m => !m.bye).map(m => ({ round: m.round, slot: m.slot, hn: m.hn, an: m.an, hg: m.hg, ag: m.ag, pen_h: m.pen_h, pen_a: m.pen_a, played: m.played, winner: m.winner ? tn[m.winner] : null })) } };
}
app.get('/api/seasons', need, h(() => db.prepare('SELECT id,name,format,ended,champion,boot,glove FROM seasons ORDER BY id DESC').all()));
app.get('/api/seasons/:id', need, h(req => {
  const s = db.prepare('SELECT * FROM seasons WHERE id=?').get(req.params.id);
  if (!s) throw new Error('Season not found');
  return { ...s, data: JSON.parse(s.data) };
}));
app.delete('/api/seasons/:id', admin, h(req => { db.prepare('DELETE FROM seasons WHERE id=?').run(req.params.id); }));
app.post('/api/seasons/archive', admin, h(req => {
  const next = String(req.body.next_name || '').trim().slice(0, 60);
  if (!next) throw new Error('Enter a name for the next season');
  const set = getSettings(), snap = seasonSnapshot(), stage = snap.fmt === 'knockout' ? 'ko' : 'league';
  if (!allMatches().some(m => m.stage === stage && m.played && !m.bye)) throw new Error('Nothing to archive yet: no results entered');
  db.transaction(() => {
    db.prepare('INSERT INTO seasons(name,format,champion,boot,glove,data) VALUES(?,?,?,?,?,?)')
      .run(set.name, snap.fmt, snap.champion, snap.scorers[0]?.name ?? null, snap.cs[0]?.name ?? null, JSON.stringify(snap.data));
    db.prepare('DELETE FROM matches').run();                              // goals, cards, lineups go with them
    if (!req.body.keep_teams) db.prepare('DELETE FROM teams').run();      // players go with their teams
    db.prepare("UPDATE settings SET value=? WHERE key='name'").run(next);
  })();
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`League app running at http://localhost:${port}`));