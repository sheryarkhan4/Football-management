# League Manager

A self-hosted web app for running a football league or knockout cup: tables, fixtures, results, scorers, cards,
clean sheets, player and team pages, season history, a live scoreboard, and one-click **share images** for
Instagram and Facebook. It installs on a phone like an app.

Plain Node.js + Express with a single SQLite file. No build step, no front-end framework, one runtime dependency.

## Features

**Competition**
- **League** (round-robin, single or double) or **knockout cup** (any number of teams, byes for top seeds, penalties for drawn ties). Each format keeps its own fixtures.
- **Head-to-head tiebreaker** (default) or goal difference first, switchable.
- Highlighted qualifying places and a custom table note, e.g. "The top 2 teams will qualify".

**Matches and stats**
- Enter scores; log goals (with scorer and minute), yellow and red cards, goalkeepers and lineups.
- Leaderboards: top scorers, keeper clean sheets, yellow cards, red cards.
- Player pages (photo, appearances, goals, cards, match history) and team pages (record, squad, match history).

**Seasons**
- Archive a finished season with its final table, champion and awards, then start a fresh one. Teams and players can be kept.
- Browse past seasons on the **Seasons** page.

**Share images** (PNG or JPEG, drawn in the browser)
- Points table, top scorers, clean sheets, yellow and red cards, results, fixtures, cup bracket.
- **Matchday** (results plus updated table), **Champions**, and **Awards** (Golden Boot and Golden Glove).
- Sizes: Instagram post 1080×1350, square 1080×1080, story 1080×1920, Facebook 1200×630.
- Uses your competition logo, team logos, tagline and table note.

**Branding**
- Competition logo, name, footer tagline. Team logos and player photos, with automatic **circle cropping** that trims black or transparent margins.

**Screens**
- **Live scoreboard** at `/#live`: rotates through the table, results, fixtures and scorers, refreshes every 15 seconds, fullscreen for a projector.
- **Installable** on Android and iPhone (PWA).

**Accounts**
- Sign-in required. The first account becomes the administrator; later sign-ups are view-only until an admin promotes them.

## Quick start

Requires **Node.js 22.13 or newer** (it uses the built-in `node:sqlite` module).

```bash
git clone <your-repo-url>
cd <repo>
npm install
npm start
```

Open <http://localhost:3000> and create your account. **The first account is the administrator.**

On first run the app creates `league.db` with a few sample teams so you can look around. Delete them from the
Teams page, or use **Competition → End of season** with *Keep teams and players* unticked.

> Node prints an `ExperimentalWarning` about SQLite. It is harmless.

## A first season in five steps

1. **Competition**: set the name, upload a logo, choose *League* or *Knockout cup*.
2. **Teams**: add each team (upload a logo if you have one).
3. **Players**: register players with a position. Register goalkeepers as `GK` so clean sheets work.
4. **Competition**: create the fixtures (round-robin, or draw the bracket).
5. **Fixtures**: type scores and press **Save**. Use **Events** on a match for goals, cards, keepers and lineups.

Then open **Share** to download images for social media.

## Rules the app applies

**Points and table**: 3 for a win, 1 for a draw. Ties on points are broken by **head-to-head** (points, then goal
difference, then goals among only the tied teams), then overall goal difference, goals scored, and name. You can
switch to *goal difference first* on the Competition page.

**Knockout**: winners advance automatically. A drawn tie needs a penalty shoot-out score with a winner. An earlier
round cannot be changed while the next round's result is entered; clear the later result first.

**Clean sheets**: a goalkeeper is credited when their team concedes 0 in a played match. The keeper is the one chosen
for that match, else the only goalkeeper in the lineup, else the team's only registered goalkeeper. A team with several
keepers needs one chosen or in the lineup.

**Appearances**: a player appears in a played match if they are in its lineup, scored, or received a card.

**Champion**: the knockout final's winner, or the table leader in a league.

## Roles

| Role   | Can do                                                                              |
|--------|-------------------------------------------------------------------------------------|
| Admin  | Everything: teams, players, fixtures, results, branding, seasons, users             |
| Viewer | Read everything, open player and team pages, download share images, use the live board |

Admins promote or delete accounts on the **Users** page. The app never lets you remove the last admin.
There is no password-reset email; an admin can delete an account so the person can register again.

## Configuration

| Variable  | Meaning                                              | Default      |
|-----------|------------------------------------------------------|--------------|
| `PORT`    | Port to listen on                                    | `3000`       |
| `DB_PATH` | Location of the SQLite database file                 | `league.db`  |

Settings such as name, format, logo, tagline and tiebreaker are stored in the database and edited in the app.

## Project structure

```
├── server.js            Express API, auth, standings, knockout logic, seasons
├── db.js                SQLite schema and automatic upgrades from older versions
├── public/
│   ├── index.html       Page shell, PWA tags
│   ├── app.js           Main interface, forms, share-image drawing
│   ├── extra.js         Team/player/season/live pages, new posters, logo cropping
│   ├── style.css        Styling
│   ├── sw.js            Service worker (installable app; data is never cached)
│   └── manifest.webmanifest, icon-*.png
├── Dockerfile, render.yaml, DEPLOY.md
└── docs/screenshots/
```

The front end is classic scripts with no bundler. Share images are drawn with the Canvas API, so they need no server
rendering.

## HTTP API (overview)

All routes are under `/api` and need a signed-in session cookie. Write routes need the admin role.

| Area       | Routes                                                                                   |
|------------|------------------------------------------------------------------------------------------|
| Auth       | `GET /auth/status`, `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`       |
| Settings   | `GET /settings`, `PUT /settings`                                                         |
| Teams      | `GET/POST /teams`, `PUT /teams/:id/logo`, `DELETE /teams/:id`                            |
| Players    | `GET/POST /players`, `PUT /players/:id/photo`, `GET /players/:id/photo`, `DELETE /players/:id` |
| Matches    | `GET /matches`, `POST /fixtures/generate`, `PUT /matches/:id`, `POST /matches/:id/goals`, `POST /matches/:id/cards`, `PUT /matches/:id/keepers`, `PUT /matches/:id/lineup` |
| Stats      | `GET /standings`, `GET /scorers`, `GET /cleansheets`, `GET /cards`                       |
| Seasons    | `GET /seasons`, `GET /seasons/:id`, `POST /seasons/archive`, `DELETE /seasons/:id`       |
| Users      | `GET /users`, `PUT /users/:id/role`, `DELETE /users/:id`                                 |

`GET /healthz` returns `ok` without signing in, for hosting health checks.

## Deploying

See [DEPLOY.md](DEPLOY.md) for a VPS with automatic HTTPS, Docker hosts, and a temporary tunnel for match day.

Two things to remember:
1. **Create your admin account immediately** after the site goes online, because the first account becomes admin.
2. **Keep the database on a persistent disk.** Anything that wipes `league.db` on restart wipes your league.

Installing on a phone and running the app behind HTTPS are covered there too. Back up by copying `league.db`.

## Security notes

- Passwords are hashed with scrypt (per-user salt). Sessions use an `HttpOnly`, `SameSite=Lax` cookie, marked `Secure` automatically when served over HTTPS.
- Repeated failed sign-ins from one address are throttled.
- Uploaded logos and photos are checked to be PNG, JPEG or WebP and are size-limited.
- Everything shown from user input is HTML-escaped.

## Limitations

- Every page needs a signed-in account; there is no public read-only view yet.
- One competition at a time; finished seasons are archived as snapshots, not live data.
- Share-image text uses the Montserrat web font; offline, a plain fallback font is used.
- SQLite is a single file. That is ideal for one league, not for many servers sharing one database.
- Built on Node's `node:sqlite`, which Node marks as experimental.

## Contributing

Issues and pull requests are welcome. The code is intentionally small and dependency-light, so please keep it that way:
no front-end build tools, and `express` as the only runtime package.

## License

Choose a license and add a `LICENSE` file (for example MIT) before publishing.