# Esha's Next Move

Search recent jobs by title and country (default: Qatar, last 24h) using JSearch (and Jooble, once a key is added).
Results are cached for 6 hours in `cache.json` to stay inside the free API limits.
Saved jobs and their application status (Not applied → Applied → Interviewing → Offer / Rejected) are stored on the server in `saved.json`,
one list per login, so all of Esha's devices see her list. Jobs saved in a browser by an older version move there automatically on first visit.

There are two logins (any username, the password decides): `APP_PASSWORD` is Esha's, `DEV_PASSWORD` is the developer's,
with its own separate saved list for testing. With neither set (locally) the site is open and uses Esha's list.

React + Vite front end (`src/`), small Node server (`server.js`) that holds the API keys.

## Run locally

Needs Node 24.2+.

```bash
npm install
cp .env.example .env   # then put your API keys in .env
npm run dev            # open http://localhost:3000, page reloads as you edit src/
npm test
```

## Production

```bash
npm run build   # builds the React app into dist/
npm start       # serves dist/ and the API
```

## Hosting

Build command: `npm install && npm run build`. Start command: `npm start`.
Set the variables from `.env.example` in your host's dashboard, including `APP_PASSWORD` and `DEV_PASSWORD`
so nobody else can use up your quota.

**Saved jobs need a disk that survives restarts.** Many free hosts wipe local files on every redeploy or restart.
Attach a persistent disk/volume and set `SAVED_FILE` to a path on it (e.g. `/data/saved.json`), or the saved list will be lost.
