# BP Tracker

A small, self-hosted blood pressure tracker. It runs as a single Docker container on your own server, stores everything in one SQLite file, and installs on your phone like an app (PWA).

![Mobile screenshots: sign in, add a reading, history](docs/mobile.png)

## Features

- **Fast entry**: scroll wheels (or type) for systolic, diastolic and pulse, with an instant colour-coded category as you pick the numbers
- **History**: 7 / 30 / 90 days or all time, with a summary table, a "readings by category" table (the share of your readings in each range of a chosen standard), a per-reading list, and three chart types: a trend chart and a box plot (both zoomable), and a histogram
- **Delete** any reading (with confirmation)
- **Blood pressure standards**: JNC 7, AHA/ACC 2017, ESC/ESH 2018, or fully custom categories and colours
- **Multiple users**: each person has their own private readings; the admin can add users, reset passwords and remove users
- **CSV export** with the export date and time in the file name (e.g. `bp-readings-2026-12-04_08-30.csv`)
- **Material Design 3** interface: bottom navigation on phones, a navigation rail and two-pane layouts on desktop, light and dark themes that follow your device
- **Zero dependencies**: just Node.js and its built-in SQLite

<details>
<summary>More screenshots</summary>

![Desktop history](docs/desktop-history.png)

![Desktop history, chart zoomed in](docs/desktop-history-zoomed.png)

![Readings by category, AHA/ACC 2017](docs/desktop-categories.png)

![Box plot with full statistics table](docs/desktop-box-plot.png)

![Box plot, zoomed in](docs/desktop-box-zoomed.png)

![Histogram of systolic readings](docs/desktop-histogram.png)

![Desktop add screen, dark theme](docs/desktop-add-dark.png)

</details>

## Quick start (Docker)

```bash
git clone https://github.com/<your-username>/bp-tracker.git
cd bp-tracker

cp .env.example .env
# edit .env and set ADMIN_PASSWORD (8+ characters)

docker compose up -d --build
```

Open <http://localhost:3000> (or `http://<server-ip>:3000`) and sign in with the admin user and password from your `.env`.

Your data is stored in `./data/bp.db`, next to `docker-compose.yml`.

> The server refuses to start until `ADMIN_PASSWORD` is set to a real password (at least 8 characters, not the `change-me-please` placeholder). If the container keeps restarting, check `docker compose logs bp`.

## Configuration

Set these in `.env` (Docker Compose reads it automatically):

| Variable | Default | Description |
| --- | --- | --- |
| `ADMIN_USER` | `admin` | Admin username (3-32 characters: letters, numbers, `.` `_` `-`) |
| `ADMIN_PASSWORD` | none, required | Admin password, at least 8 characters |
| `COOKIE_SECURE` | unset | Set to `1` to add the `Secure` flag to the session cookie when you serve HTTPS without a reverse proxy that sends `X-Forwarded-Proto`. Behind a normal proxy it is detected automatically. |

Advanced (rarely needed): `PORT` (default `3000`; inside Docker, change the published port in `docker-compose.yml` instead) and `DB` (path of the SQLite file; the Docker image uses `/data/bp.db`).

## Forgot the admin password?

The admin account is controlled by `.env`, and it is re-applied **every time the container starts**.

1. Edit `ADMIN_PASSWORD` in `.env`.
2. Run `docker compose up -d` (a plain `docker compose restart` does **not** pick up changed values).

That's it. The admin's readings are kept, and the admin is signed out on all devices.

Because of this, the admin password cannot be changed from inside the app (the change would be reverted on the next start). Changing `ADMIN_USER` renames the same account; its data is kept.

## Users

- The admin sees a **Users** section in **Settings** to add users, reset a user's password, or delete a user (which also deletes that user's readings).
- Regular users can change their own password in **Settings → Account**.
- Everyone only ever sees their own readings, including the admin. There is no way to view another user's data through the app.
- Usernames are case-insensitive. Passwords must be 8-200 characters.
- Resetting a password, or a user changing their own, signs out that user's other devices.

## Chart types and statistics

Switch between the views with the toggle at the top of the chart card. Your choice is remembered.

| View | What it shows |
| --- | --- |
| **Trend** | Systolic and diastolic over time, with the category thresholds. Summary table: average, min and max. Supports zoom and pan (below). |
| **Box plot** | Zoomable. One box each for systolic, diastolic and pulse. **Box** = 25th to 75th percentile, **line** = median, **diamond** = mean, **whiskers** = 5th to 95th percentile, **dots** = min and max. Hover for the exact values. |
| **Histogram** | How many readings fell in each 5-unit range (10-unit if the spread is very wide), for systolic, diastolic or pulse. Bars are coloured by blood pressure category; faded bars lie outside the 5th to 95th percentile; solid and dashed lines mark the median and mean. |

In the box plot and histogram views the summary table lists everything: max, 95th, 75th, median, mean, 25th, 5th, min and the standard deviation.

- Percentiles use linear interpolation (the same as Excel's `PERCENTILE.INC` and NumPy's default). The standard deviation is the sample standard deviation. Table values are rounded to whole numbers (standard deviation to one decimal).
- With few readings the 5th and 95th percentiles sit very close to the min and max. The app tells you when a range has fewer than 20 readings, and shows a distribution only from 3 readings up.
- The plots cover the selected date range (7 / 30 / 90 days or all).
- Clinical guidance for home monitoring is based on the **average** of readings over about a week (see the disclaimer below), so treat the percentile views as a way to explore the spread of your readings, not as a diagnosis.

## Session filters

The "Readings used" dropdown decides which readings go into the summary, charts and category table. Add, edit or delete filters under Settings; they are saved on the server, per user.

A session starts at a reading and includes every reading in the following window. For each session, in order: drop it if it has fewer than the minimum readings, skip the first N, keep all / lowest N / highest N (ranked by systolic, diastolic or total), then keep them separate or combine them by mean or median (rounded to whole numbers, dated at the first reading used).

The list still shows every reading and marks the ones not used. CSV export is not filtered. Filtered numbers can differ from an average of all readings, so tell your doctor which filter you used.

## Readings by category

Below the summary there is a **Readings by category** table. For every range of a blood pressure standard it shows, side by side, the share of readings in the selected date range that fell into it by **systolic** and by **diastolic**, each with the count, the mmHg range and a bar, plus a stacked bar per column.

- **Standard**: JNC 7, AHA/ACC 2017 or ESC/ESH 2018 (plus "Custom" if you have edited the categories in Settings). It starts on the standard you chose in Settings. This is the only dropdown; the systolic and diastolic columns are always shown together.
- Each column classifies by its own number only. Some categories are defined by one number alone (for example AHA/ACC's "Elevated" has no diastolic range), and these show `<80` or `n/a` with 0 readings.
- A **Low** row (readings below your low thresholds, 90/60 by default) is always included, so each column adds up to 100%.
- Percentages are shown to one decimal and each column always adds up to exactly 100.0.
- This is a view only. Changing the standard here does not change the colours used elsewhere in the app; that is still set in Settings. The dropdown choice is remembered.

## Zooming the trend chart and the box plot

Zoom and pan are available in the **Trend** and **Box plot** views. A chart starts fully zoomed out, and each chart keeps its own zoom when you switch between them. Zoom in to inspect a few days or a single reading. The axis labels adapt (days when zoomed out, hours and minutes when zoomed in). A **Reset zoom** button appears while zoomed, and changing the date range resets the zoom.

| | Desktop (mouse / trackpad) | Phone / tablet (touch) |
| --- | --- | --- |
| Zoom the main axis (time on Trend, values on Box plot) | Scroll wheel | Pinch along that axis |
| Zoom the other axis (values on Trend, across the three boxes on Box plot) | `Shift` + scroll | Pinch along that axis |
| Zoom both | `Ctrl` / `⌘` + scroll, or trackpad pinch | Pinch diagonally |
| Pan | Drag, or swipe sideways on a trackpad | Drag with one finger |
| Reset | Double-click | Double-tap |

Notes:

- Zooming is centred on the cursor or between your fingers.
- **Mouse:** the wheel zooms while the cursor is over the chart. When the chart can't zoom out any further, the wheel scrolls the page instead, so you never get stuck.
- **Touch:** an un-zoomed chart lets the page scroll normally. Once zoomed, one-finger drags move the chart instead of the page, so scroll the page by swiping outside the chart (or reset the zoom).
- Trend zoom stops at about 30 minutes and 10 mmHg. Box plot zoom stops at about 8 mmHg and a single box.
- The summary table, the category table and the list always cover the whole selected date range, regardless of zoom. Changing the date range resets the zoom.

## Install on your phone (PWA)

Open the app in Chrome (Android) or Safari (iOS) and use **Install app** / **Add to Home Screen**.

Pull-to-refresh is disabled in the app. Instead it loads the latest version every time you launch it, and it re-fetches your readings whenever you return to it after more than 30 seconds in the background.

Browsers only allow installing a web app and running its service worker over **HTTPS** (or on `localhost`). Over plain `http://192.168.x.x:3000` you can use the app in the browser, but you can't install it. See the next section.

## Running it on the internet, or over HTTPS

If you want to use it away from home, or install it as an app, put it behind a reverse proxy that provides HTTPS. For example with [Caddy](https://caddyserver.com/), which gets certificates automatically:

```
bp.example.com {
    reverse_proxy localhost:3000
}
```

Behind nginx, make sure you forward the protocol so the session cookie is marked `Secure`:

```
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header Host $host;
```

Without HTTPS, passwords are sent unencrypted, so only use plain HTTP on a network you trust.

## Backups and updating

**Backup**: everything lives in `./data/bp.db`. Copy that file while the app is idle, or for a guaranteed-consistent copy:

```bash
sqlite3 data/bp.db ".backup 'bp-backup.db'"
```

**Update**:

```bash
git pull
docker compose up -d --build
```

The database is upgraded automatically. If you are coming from an older version without logins, your existing readings become the admin's readings.

## Run without Docker

You need Node.js **22.13 or newer** (it uses the built-in `node:sqlite`).

```bash
ADMIN_PASSWORD='choose-a-password' npm start
```

The database is created as `bp.db` in the project folder (or wherever `DB` points).

## Data format

**Export** (Settings → Data → Export) gives a CSV of your own readings:

```
timestamp,systolic,diastolic,pulse,note
```

Timestamps are ISO 8601 in UTC. The file name uses your local time.

## How it works

- `server.js`: a single-file Node HTTP server with a JSON API and SQLite storage
- `public/`: the web app (plain HTML, CSS and JavaScript, no build step), manifest and service worker
- Passwords are hashed with scrypt and a per-user salt
- Sessions are random tokens stored hashed in the database; the browser keeps them in an `HttpOnly`, `SameSite=Lax` cookie for 90 days
- The signed-in user comes only from the session, never from the request
- Failed sign-ins are throttled (5 failures per username, or 20 per IP, in 10 minutes). The counters are in memory, so restarting the container clears them.

<details>
<summary>API reference</summary>

All endpoints except `POST /api/login` and `POST /api/logout` require a valid session.

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/login` | `{username, password}`: signs in and sets the session cookie |
| `POST` | `/api/logout` | Ends the session |
| `GET` | `/api/me` | The signed-in user |
| `GET` | `/api/readings` | Your readings, oldest first |
| `POST` | `/api/readings` | `{sys, dia, pulse?, ts, note?}`: add a reading |
| `DELETE` | `/api/readings/:id` | Delete one of your readings |
| `GET` | `/api/export.csv?stamp=YYYY-MM-DD_HH-mm` | CSV download |
| `POST` | `/api/password` | `{current, password}`: change your password (not for the admin) |
| `GET` | `/api/users` | Admin: list users |
| `POST` | `/api/users` | Admin: `{username, password}`: create a user |
| `POST` | `/api/users/:id/password` | Admin: `{password}`: reset a user's password |
| `DELETE` | `/api/users/:id` | Admin: delete a user and their readings |

</details>

## Project layout

```
.
├── server.js               API, auth, SQLite
├── public/                 web app (index.html), service worker, manifest, icon
├── Dockerfile
├── docker-compose.yml
├── .env.example            copy to .env and set your admin password
└── docs/                   screenshots used in this README
```

## Known limitations

- The app icon is an SVG only. Adding PNG and "maskable" icons would make the installed icon fill Android's adaptive icon shape.
- Display settings (chosen standard, category colours) are stored per user **in the browser**, not on the server, so they don't follow you to another device.
- Login throttling is per process and in memory.
- The database is not encrypted at rest. Protect `./data` with your server's disk and file permissions.
- Category presets (JNC 7, AHA/ACC 2017, ESC/ESH 2018) are provided for convenience. Adjust them in Settings to match the guidance from your own clinician.

## Disclaimer

BP Tracker is a personal logging tool. It is **not a medical device** and does not give medical advice. Talk to a doctor about your readings, and seek medical attention for very high readings or symptoms.

## License

[MIT](LICENSE)
