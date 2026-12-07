# Esha's Next Move

Search recent jobs by title and country (default: Qatar, last 24h) using JSearch (and Jooble, once a key is added).
Results are cached for 6 hours in `cache.json` to stay inside the free API limits.
Saved jobs and their application status (Not applied → Applied → Interviewing → Offer / Rejected) are stored on the server,
one list per login, so all of Esha's devices see her list: in Upstash Redis when hosted, in `saved.json` locally.
Jobs saved in a browser by an older version move there automatically on first visit.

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

## Hosting for free (Render + Upstash)

Free hosts wipe their disk on every restart, so saved jobs go to a free Upstash Redis database instead.

1. **Upstash:** sign up at upstash.com, create a Redis database (free plan, region close to where you'll host),
   and copy its `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` from the database page.
2. **Render:** sign up at render.com with GitHub, then New → Web Service → this repository.
   - Build command: `npm install && npm run build`
   - Start command: `npm start`
   - Instance type: Free
   - Leave the health check path empty (every page needs a password, so a health check would be refused).
3. **Environment variables** (in Render's Environment tab): `RAPIDAPI_KEY`, `APP_PASSWORD`, `DEV_PASSWORD`,
   `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and optionally `JOOBLE_KEY`. Don't set `SAVED_FILE`.
4. Deploy. Render redeploys on every push to `main`.

Needs Node 24.2+: Render follows `engines` in `package.json`; if the build log shows an older Node, add `NODE_VERSION=24` too.
On the free plan the site sleeps after ~15 minutes without visitors; the next visit takes up to a minute to wake it.
If the Upstash URL or token is wrong, the server refuses to start and the Render log says why.

**A host with a persistent disk** works too: skip Upstash and set `SAVED_FILE` to a path on the disk (e.g. `/data/saved.json`).
