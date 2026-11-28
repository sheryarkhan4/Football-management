const express = require('express');
const crypto = require('crypto');
const db = require('./db');

const app = express();
app.use(express.json({ limit: '600kb' }));
app.use(express.static('public'));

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
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`);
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
  for (const [k, max] of [['tagline', 120], ['note', 160]])          // poster text
    if (req.body[k] !== undefined) up.run(k, String(req.body[k]).trim().slice(0, max));
  if (req.body.qualify !== undefined)                                  // places highlighted as "qualifying"
    up.run('qualify', String(Math.min(32, Math.max(0, parseInt(req.body.qualify, 10) || 0))));
  if (req.body.logo !== undefined) {                                   // competition logo ('' clears it)
    const l = req.body.logo;
    if (l !== '' && !(typeof l === 'string' && l.length < 350000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(l)))
      throw new Error('Invalid image (use PNG, JPG or WebP)');
    up.run('logo', l);
  }
}));

// ================= Teams (with logos) =================
app.get('/api/teams', need, h(() => db.prepare('SELECT * FROM teams ORDER BY name').all()));
app.post('/api/teams', admin, h(req => {
  const name = (req.body.name || '').trim();
  if (!name) throw new Error('Name required');
  return { id: Number(db.prepare('INSERT INTO teams(name) VALUES(?)').run(name).lastInsertRowid) };
}));
app.put('/api/teams/:id/logo', admin, h(req => {
  const logo = req.body.logo;
  const ok = logo === null || (typeof logo === 'string' && logo.length < 350000 &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logo));
  if (!ok) throw new Error('Invalid image (use PNG, JPG or WebP)');
  db.prepare('UPDATE teams SET logo=? WHERE id=?').run(logo, req.params.id);
}));
app.delete('/api/teams/:id', admin, h(req => { db.prepare('DELETE FROM teams WHERE id=?').run(req.params.id); }));

// ================= Players =================
app.get('/api/players', need, h(() => db.prepare(`
  SELECT p.*, t.name team,
    (SELECT COUNT(*) FROM goals g WHERE g.player_id=p.id) goals
  FROM players p JOIN teams t ON t.id=p.team_id ORDER BY t.name, p.name`).all()));
app.post('/api/players', admin, h(req => {
  const { name, team_id, pos } = req.body;
  if (!name?.trim() || !team_id) throw new Error('Name and team required');
  db.prepare('INSERT INTO players(name,pos,team_id) VALUES(?,?,?)').run(name.trim(), pos || 'MF', team_id);
}));
app.delete('/api/players/:id', admin, h(req => { db.prepare('DELETE FROM players WHERE id=?').run(req.params.id); }));

// ================= Matches & knockout logic =================
const koRounds = () => db.prepare("SELECT MAX(round) r FROM matches WHERE stage='ko'").get().r || 0;
const isBye = m => m.stage === 'ko' && m.round === 1 && (m.home == null) !== (m.away == null);

function winnerOf(m) {                       // team id of the winner of a knockout tie, or null
  if (m.stage !== 'ko') return null;
  if (isBye(m)) return m.home ?? m.away;
  if (m.home == null || m.away == null || !m.played || m.hg == null || m.ag == null) return null;
  if (m.hg !== m.ag) return m.hg > m.ag ? m.home : m.away;
  if (m.pen_h == null || m.pen_a == null || m.pen_h === m.pen_a) return null;
  return m.pen_h > m.pen_a ? m.home : m.away;
}
function settle(id) {                        // push this tie's winner into the next round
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
  const gs = db.prepare(`SELECT g.*, p.name pn FROM goals g
    JOIN players p ON p.id=g.player_id ORDER BY minute`).all();
  const cs = db.prepare(`SELECT c.*, p.name pn FROM cards c JOIN players p ON p.id=c.player_id ORDER BY minute`).all();
  ms.forEach(m => { m.goals = gs.filter(g => g.match_id === m.id); m.cards = cs.filter(c => c.match_id === m.id); m.winner = winnerOf(m); m.bye = isBye(m); });
  return ms;
}
app.get('/api/matches', need, h(allMatches));

function genLeague(ids, double) {
  let t = ids.slice(); if (t.length % 2) t.push(null);
  const n = t.length, list = [];
  for (let r = 0; r < n - 1; r++) {             // circle method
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
  let order = [1];                              // standard seeding: top seeds get the byes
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
    db.prepare('INSERT INTO goals(match_id,player_id,team_id,minute) VALUES(?,?,?,?)')
      .run(m.id, p.id, p.team_id, +req.body.minute || 0);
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


// ================= Cards, keepers, clean sheets =================
app.post('/api/matches/:id/cards', admin, h(req => {
  const m = db.prepare('SELECT * FROM matches WHERE id=?').get(req.params.id);
  const p = db.prepare('SELECT * FROM players WHERE id=?').get(req.body.player_id);
  if (!m || !p) throw new Error('Match or player not found');
  if (p.team_id !== m.home && p.team_id !== m.away) throw new Error('Player is not in this match');
  if (!['yellow', 'red'].includes(req.body.type)) throw new Error('Card must be yellow or red');
  db.prepare('INSERT INTO cards(match_id,player_id,team_id,type,minute) VALUES(?,?,?,?,?)')
    .run(m.id, p.id, p.team_id, req.body.type, +req.body.minute || 0);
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

app.get('/api/cards', need, h(() => db.prepare(`
  SELECT p.name, t.name team, SUM(c.type='yellow') yellow, SUM(c.type='red') red
  FROM cards c JOIN players p ON p.id=c.player_id JOIN teams t ON t.id=p.team_id GROUP BY p.id`).all()));

app.get('/api/cleansheets', need, h(() => {
  const players = Object.fromEntries(db.prepare('SELECT * FROM players').all().map(p => [p.id, p]));
  const teams = Object.fromEntries(db.prepare('SELECT * FROM teams').all().map(t => [t.id, t.name]));
  const gks = {}; Object.values(players).filter(p => p.pos === 'GK').forEach(p => (gks[p.team_id] ||= []).push(p));
  const tally = {};
  allMatches().filter(m => m.played && !m.bye && m.hg != null && m.ag != null).forEach(m => {
    [[m.home, m.hk, m.ag], [m.away, m.ak, m.hg]].forEach(([team, chosen, conceded]) => {
      if (conceded !== 0) return;
      const list = gks[team] || [];
      const k = chosen ? players[chosen] : (list.length === 1 ? list[0] : null);   // several keepers: must be chosen
      if (k) tally[k.id] = (tally[k.id] || 0) + 1;
    });
  });
  return Object.entries(tally).map(([id, n]) => ({ name: players[id].name, team: teams[players[id].team_id], n }))
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}));

// ================= Standings (league stage only) & stats =================
app.get('/api/standings', need, h(() => {
  const T = {};
  db.prepare('SELECT * FROM teams').all().forEach(t =>
    T[t.id] = { id: t.id, name: t.name, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] });
  allMatches().filter(m => m.played && m.stage === 'league').forEach(m => {
    const a = T[m.home], b = T[m.away]; if (!a || !b) return;
    a.p++; b.p++; a.gf += m.hg; a.ga += m.ag; b.gf += m.ag; b.ga += m.hg;
    if (m.hg > m.ag) { a.w++; b.l++; a.pts += 3; a.form.push('W'); b.form.push('L'); }
    else if (m.hg < m.ag) { b.w++; a.l++; b.pts += 3; b.form.push('W'); a.form.push('L'); }
    else { a.d++; b.d++; a.pts++; b.pts++; a.form.push('D'); b.form.push('D'); }
  });
  return Object.values(T).sort((x, y) =>
    y.pts - x.pts || (y.gf - y.ga) - (x.gf - x.ga) || y.gf - x.gf || x.name.localeCompare(y.name));
}));

app.get('/api/scorers', need, h(() => db.prepare(`
  SELECT p.name, t.name team, COUNT(*) goals FROM goals g
  JOIN players p ON p.id=g.player_id JOIN teams t ON t.id=p.team_id
  GROUP BY p.id ORDER BY goals DESC, p.name LIMIT 10`).all()));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`League app running at http://localhost:${port}`));