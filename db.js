const { DatabaseSync } = require('node:sqlite');   // built into Node 22.13+
const db = new DatabaseSync('league.db');
db.exec('PRAGMA foreign_keys = ON');
db.transaction = fn => (...args) => {
  db.exec('BEGIN');
  try { const r = fn(...args); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
};

db.exec(`
CREATE TABLE IF NOT EXISTS teams(
  id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS players(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, pos TEXT NOT NULL DEFAULT 'MF',
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS matches(
  id INTEGER PRIMARY KEY, round INTEGER NOT NULL,
  home INTEGER REFERENCES teams(id) ON DELETE CASCADE,
  away INTEGER REFERENCES teams(id) ON DELETE CASCADE,
  hg INTEGER, ag INTEGER, played INTEGER NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT 'league', slot INTEGER, pen_h INTEGER, pen_a INTEGER);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO settings(key,value) VALUES('name','Premier Season'),('format','league'),('qualify','2'),('tagline',''),('note',''),('logo','');
CREATE TABLE IF NOT EXISTS goals(
  id INTEGER PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team_id INTEGER NOT NULL, minute INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS cards(
  id INTEGER PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  team_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('yellow','red')),
  minute INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  pass TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer',
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL);
`);

// ---- migrations for databases created by earlier versions ----
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
if (!cols('teams').includes('logo')) db.exec('ALTER TABLE teams ADD COLUMN logo TEXT');
if (!cols('matches').includes('stage')) {            // rebuild matches (nullable teams + knockout columns)
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`BEGIN;
    CREATE TABLE matches_new(
      id INTEGER PRIMARY KEY, round INTEGER NOT NULL,
      home INTEGER REFERENCES teams(id) ON DELETE CASCADE,
      away INTEGER REFERENCES teams(id) ON DELETE CASCADE,
      hg INTEGER, ag INTEGER, played INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'league', slot INTEGER, pen_h INTEGER, pen_a INTEGER);
    INSERT INTO matches_new(id,round,home,away,hg,ag,played) SELECT id,round,home,away,hg,ag,played FROM matches;
    DROP TABLE matches;
    ALTER TABLE matches_new RENAME TO matches;
  COMMIT;`);
  db.exec('PRAGMA foreign_keys = ON');
}

// goalkeepers chosen per match (for clean sheets)
if (!cols('matches').includes('hk')) { db.exec('ALTER TABLE matches ADD COLUMN hk INTEGER'); db.exec('ALTER TABLE matches ADD COLUMN ak INTEGER'); }

// Sample league data on first run
if (!db.prepare('SELECT COUNT(*) c FROM teams').get().c) {
  const t = db.prepare('INSERT INTO teams(name) VALUES(?)');
  ['Peshawar United', 'Khyber FC', 'Swat Strikers', 'Mardan Rovers', 'Kohat City', 'Abbottabad Athletic'].forEach(n => t.run(n));
  const p = db.prepare('INSERT INTO players(name,pos,team_id) VALUES(?,?,?)');
  [['Ahmad Khan','FW',1],['Bilal Shah','MF',1],['Imran Afridi','FW',2],['Hamza Yousafzai','DF',2],
   ['Sami Ullah','FW',3],['Zeeshan Ali','GK',3],['Faisal Mehsud','FW',4],['Naveed Iqbal','FW',5],
   ['Usman Tariq','MF',6]].forEach(x => p.run(...x));
}
module.exports = db;