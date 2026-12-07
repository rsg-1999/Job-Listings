import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { access, constants, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname } from 'node:path';

// import.meta.main (used below to start the server) arrived in Node 24.2; without it the server would exit silently
if (!('main' in import.meta)) throw new Error(`Node 24.2 or newer is required; this is ${process.version}.`);

try { process.loadEnvFile(); } catch {} // hosts set env vars directly, so .env is optional

const PORT = process.env.PORT || 3000;
const TTL = 6 * 60 * 60 * 1000;
const CACHE_FILE = new URL('./cache.json', import.meta.url);
const DIST = new URL('./dist/', import.meta.url);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

export const COUNTRIES = {
  qa: 'Qatar', ae: 'United Arab Emirates', sa: 'Saudi Arabia', kw: 'Kuwait', bh: 'Bahrain',
  om: 'Oman', in: 'India', gb: 'United Kingdom', us: 'United States',
};
// JSearch only supports these buckets, so the UI offers exactly these
export const WINDOWS = { today: 24, '3days': 72, week: 168, month: 720 };

let cache = {};
try { cache = JSON.parse(await readFile(CACHE_FILE, 'utf8')); } catch {}

// Saved jobs + application status, one list per login ({ esha: [...], dev: [...] }), shared by all of that login's devices.
// Stored in Upstash Redis when its two env vars are set (free hosts have no lasting disk), otherwise in a local file.
// shortcut: the list is read once at startup and kept in memory, so this assumes one server instance (true on free tiers).
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
if (!UPSTASH_URL !== !UPSTASH_TOKEN) {
  throw new Error('Set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or neither.');
}
const SAVED_KEY = 'saved-jobs';

// One Redis command over Upstash's REST API, e.g. ['GET', 'saved-jobs']
async function redis(command) {
  const res = await fetch(UPSTASH_URL, {
    method: 'POST', headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }, body: JSON.stringify(command),
  }).catch(e => { throw new Error(`Can't reach Upstash at ${UPSTASH_URL} (${e.cause?.code || e.message})`); });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`Upstash ${res.status}: ${body.error || 'request failed'}`);
  return body.result;
}

// SAVED_FILE lets a host point this at a persistent disk; relative paths are next to server.js.
const SAVED_FILE = new URL(process.env.SAVED_FILE || './saved.json', import.meta.url);
let saved = {};
if (UPSTASH_URL) {
  // A failed read stops the server rather than starting empty and overwriting her list
  saved = JSON.parse(await redis(['GET', SAVED_KEY]) ?? '{}');
} else {
  // Fail the deploy loudly rather than run with every save quietly failing (e.g. disk mounted at a different path)
  try {
    await access(new URL('.', SAVED_FILE), constants.W_OK);
  } catch {
    throw new Error(`Can't save jobs to ${fileURLToPath(SAVED_FILE)}: that folder doesn't exist or isn't writable. `
      + 'Check SAVED_FILE matches where the persistent disk is mounted.');
  }
  try {
    saved = JSON.parse(await readFile(SAVED_FILE, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e; // unreadable file: stop rather than start empty and overwrite her list
  }
}
if (Array.isArray(saved)) saved = { esha: saved }; // stored before per-login lists

const SAVED_FIELDS = ['title', 'company', 'location', 'posted', 'link', 'via', 'source', 'status', 'statusAt'];
// Trust boundary: keep only known text fields, capped, from a list of sane size
export function cleanSaved(list) {
  if (!Array.isArray(list) || list.length > 2000) throw new Error('Saved list must be an array of at most 2000 jobs');
  return list.map(job => Object.fromEntries(
    SAVED_FIELDS.filter(f => typeof job?.[f] === 'string').map(f => [f, job[f].slice(0, 2000)]),
  ));
}

// One write at a time, so an older list can't land after a newer one.
// File: write a temp file then rename so a crash can't leave half a file.
let writing = Promise.resolve();
function persistSaved() {
  const tmp = new URL(SAVED_FILE.href + '.tmp');
  writing = writing.catch(() => {}).then(async () => {
    if (UPSTASH_URL) return redis(['SET', SAVED_KEY, JSON.stringify(saved)]);
    await writeFile(tmp, JSON.stringify(saved));
    await rename(tmp, SAVED_FILE);
  });
  return writing;
}

async function readBody(req, limit = 2e6) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw new Error('Request too large');
  }
  return body;
}

async function jsearch(title, country, window) {
  const key = process.env.RAPIDAPI_KEY;
  const url = new URL('https://jsearch.p.rapidapi.com/search-v2');
  url.search = new URLSearchParams({
    // language: JSearch defaults to Arabic for Gulf countries
    query: `${title} jobs in ${COUNTRIES[country]}`, country, language: 'en', date_posted: window, num_pages: 1,
  });
  const res = await fetch(url, { headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'jsearch.p.rapidapi.com' } });
  if (!res.ok) throw new Error(`JSearch ${res.status}: ${(await res.text()).slice(0, 200)}`, { cause: res.status });
  const { data } = await res.json();
  return (data?.jobs || []).map(j => ({
    title: j.job_title, company: j.employer_name,
    location: j.job_location || [j.job_city, j.job_country].filter(Boolean).join(', '),
    posted: j.job_posted_at_datetime_utc, link: j.job_apply_link, via: j.job_publisher, source: 'JSearch',
  }));
}

async function jooble(title, country, window) {
  const key = process.env.JOOBLE_KEY;
  const res = await fetch(`https://jooble.org/api/${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keywords: title, location: COUNTRIES[country] }),
  });
  if (!res.ok) throw new Error(`Jooble ${res.status}: ${(await res.text()).slice(0, 200)}`, { cause: res.status });
  const { jobs = [] } = await res.json();
  const mapped = jobs.map(j => ({
    title: j.title, company: j.company, location: j.location, posted: j.updated, link: j.link, via: j.source, source: 'Jooble',
  }));
  return recent(mapped, window); // Jooble has no date filter of its own
}

export function recent(jobs, window, now = Date.now()) {
  const since = now - WINDOWS[window] * 3600e3;
  return jobs.filter(j => Date.parse(j.posted) >= since);
}

export function dedupe(jobs) {
  const seen = new Set();
  return jobs.filter(j => {
    const k = `${j.title}|${j.company}`.toLowerCase();
    return !seen.has(k) && seen.add(k);
  });
}

async function search(params) {
  const title = (params.get('title') || '').trim();
  const country = params.get('country') || 'qa';
  const window = params.get('window') || 'today';
  if (!title || title.length > 100 || !Object.hasOwn(COUNTRIES, country) || !Object.hasOwn(WINDOWS, window)) {
    return [400, { error: 'Please enter a job title (up to 100 characters).' }];
  }

  // Only ask the sources we have a key for, so a failure isn't mistaken for "no jobs"
  const sources = [process.env.RAPIDAPI_KEY && jsearch, process.env.JOOBLE_KEY && jooble].filter(Boolean);
  if (!sources.length) return [500, { error: "Search isn't set up yet (the API keys are missing)." }];

  const key = `${title.toLowerCase()}|${country}|${window}`;
  const hit = cache[key];
  if (hit && Date.now() - hit.at < TTL) return [200, { ...hit, cached: true, partial: false }];

  const results = await Promise.allSettled(sources.map(source => source(title, country, window)));
  // Raw API errors go to the server log; the page gets plain language
  const failed = results.filter(r => r.status === 'rejected').map(r => r.reason);
  failed.forEach(e => console.error(e.message));
  if (failed.length === results.length) {
    return [502, {
      error: failed.some(e => e.cause === 429)
        ? "You've reached the search limit for now. Please try again later."
        : "The job sites aren't responding right now. Please try again in a few minutes.",
    }];
  }

  const entry = { at: Date.now(), jobs: dedupe(results.flatMap(r => r.value || [])) };
  if (!failed.length) { // never cache a partial result
    for (const k in cache) if (Date.now() - cache[k].at > TTL) delete cache[k];
    cache[key] = entry;
    await writeFile(CACHE_FILE, JSON.stringify(cache));
  }
  return [200, { ...entry, cached: false, partial: failed.length > 0 }];
}

// Which login a request is, from its Basic-auth password (any username works): 'esha' or 'dev', null if wrong.
// With neither password set (running locally) the site is open and uses Esha's list.
const sha = text => createHash('sha256').update(text).digest();
export function loginFor(authorization, env = process.env) {
  const logins = [['esha', env.APP_PASSWORD], ['dev', env.DEV_PASSWORD]].filter(([, pw]) => pw);
  if (!logins.length) return 'esha';
  const encoded = (authorization || '').split(' ')[1] || '';
  const given = sha(Buffer.from(encoded, 'base64').toString().split(':').slice(1).join(':'));
  return logins.find(([, pw]) => timingSafeEqual(sha(pw), given))?.[0] ?? null;
}

const server = http.createServer(async (req, res) => {
  const login = loginFor(req.headers.authorization);
  if (!login) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="jobs"' });
    return res.end();
  }
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/jobs') {
      const [status, body] = await search(url.searchParams);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(body));
    }
    if (url.pathname === '/api/saved') {
      // shortcut: the whole list is replaced on each change, last write wins; fine for one person, needs per-item updates for a team
      if (req.method === 'PUT') {
        let next;
        try {
          next = cleanSaved(JSON.parse(await readBody(req)));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: e.message }));
        }
        saved[login] = next;
        await persistSaved();
        res.writeHead(204);
        return res.end();
      }
      // X-Login lets the page show a "Dev" label, so an empty dev list isn't mistaken for hers
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Login': login });
      return res.end(JSON.stringify(saved[login] || []));
    }
    if (vite) return vite.middlewares(req, res);
    await serveBuilt(url.pathname, res);
  } catch (e) {
    console.error(e);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Something went wrong. Please try again.' }));
  }
});

// Production: serve the React build from dist/ (run `npm run build` first)
async function serveBuilt(pathname, res) {
  const file = new URL('.' + (pathname === '/' ? '/index.html' : pathname), DIST);
  let body;
  try {
    if (!file.href.startsWith(DIST.href)) throw new Error('outside dist');
    body = await readFile(file);
  } catch {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file.pathname)] || 'application/octet-stream' });
  res.end(body);
}

let vite; // dev only: Vite serves the React source with live reload
if (import.meta.main) {
  if (process.argv.includes('--dev')) {
    const { createServer } = await import('vite');
    vite = await createServer({ server: { middlewareMode: true, hmr: { server } } });
  }
  server.listen(PORT, () => console.log(`Open http://localhost:${PORT}`));
}
