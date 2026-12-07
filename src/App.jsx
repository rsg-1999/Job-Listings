import { useEffect, useRef, useState } from 'react';
import JobCard from './JobCard.jsx';
import { ago } from './ago.js';
import { STATUSES, statusOf, view } from './jobs.js';

// Must match COUNTRIES and WINDOWS in server.js
const COUNTRIES = [
  ['qa', 'Qatar'], ['ae', 'United Arab Emirates'], ['sa', 'Saudi Arabia'], ['kw', 'Kuwait'], ['bh', 'Bahrain'],
  ['om', 'Oman'], ['in', 'India'], ['gb', 'United Kingdom'], ['us', 'United States'],
];
const WINDOWS = [['today', '24 hours'], ['3days', '3 days'], ['week', '7 days'], ['month', '30 days']];
const COUNTRY = Object.fromEntries(COUNTRIES);
const WINDOW = Object.fromEntries(WINDOWS);
const wider = w => WINDOWS[WINDOWS.findIndex(([x]) => x === w) + 1]?.[0]; // undefined after 30 days

// The search lives in the address bar (?title=…&country=…&window=…) so refresh, bookmarks and shared links keep it
function searchFromUrl() {
  const p = new URLSearchParams(location.search);
  const pick = (value, allowed, fallback) => Object.hasOwn(allowed, value) ? value : fallback;
  return {
    title: (p.get('title') || '').slice(0, 100),
    country: pick(p.get('country'), COUNTRY, 'qa'),
    window: pick(p.get('window'), WINDOW, 'week'),
  };
}

const keyOf = job => job.link || `${job.title}|${job.company}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Saved jobs live on the server, so her phone and laptop share one list and one set of statuses
function useSavedJobs() {
  const [saved, setSaved] = useState(null); // null until loaded: changes are refused so an empty list never overwrites hers
  const [syncError, setSyncError] = useState('');
  const [login, setLogin] = useState(''); // 'esha' or 'dev', from the server
  const queue = useRef(Promise.resolve()); // server requests run one at a time, in order
  const dirty = useRef(false); // a change failed to save: don't pull the server copy over it
  const edits = useRef(0); // bumped on every change, so a refresh queued before it won't undo it on screen
  const loaded = useRef(false);

  const enqueue = task => (queue.current = queue.current.catch(() => {}).then(task));
  const put = list => fetch('/api/saved', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(list),
  }).then(res => { if (!res.ok) throw new Error(); });

  function load() {
    if (dirty.current) return;
    const at = edits.current;
    enqueue(async () => {
      const res = await fetch('/api/saved');
      if (!res.ok) throw new Error();
      setLogin(res.headers.get('X-Login') || '');
      const server = await res.json();
      // One-time move of jobs saved in this browser before the list moved to the server
      let local = [];
      try { local = JSON.parse(localStorage.getItem('savedJobs')) || []; } catch {}
      const extra = local.filter(l => !server.some(s => keyOf(s) === keyOf(l)));
      const list = [...server, ...extra];
      if (extra.length) await put(list);
      localStorage.removeItem('savedJobs');
      if (edits.current !== at) return;
      loaded.current = true;
      setSaved(list);
      setSyncError('');
    }).catch(() => {
      if (!loaded.current) setSyncError("Couldn't load your saved jobs."); // a failed refresh keeps the list on screen
    });
  }

  function commit(next) {
    edits.current++;
    setSaved(next);
    enqueue(() => put(next)).then(
      () => { dirty.current = false; setSyncError(''); },
      () => { dirty.current = true; setSyncError("Couldn't save your last change."); },
    );
  }

  // Load once, and again whenever she comes back to the tab, so a change made on another device shows up here
  useEffect(() => {
    load();
    const onShow = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, []);

  const list = saved || [];
  const same = job => s => keyOf(s) === keyOf(job);
  const stamp = status => ({ status, statusAt: new Date().toISOString() });
  const change = edit => saved && commit(edit(saved));
  return {
    saved: list,
    login,
    ready: saved !== null,
    syncError,
    retry: () => saved ? commit(saved) : load(),
    indexOf: job => list.findIndex(same(job)),
    save: job => change(l => [{ ...job, ...stamp('saved') }, ...l]),
    remove: job => change(l => l.filter(s => !same(job)(s))),
    restore: (job, i) => change(l => l.some(same(job)) ? l : l.toSpliced(i, 0, job)),
    setStatus: (job, status) => change(l => l.map(s => same(job)(s) ? { ...s, ...stamp(status) } : s)),
  };
}

export default function App() {
  const [form, setForm] = useState(searchFromUrl);
  const [result, setResult] = useState(null); // last finished search: { jobs, query, at, cached, partial }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('results');
  const [filter, setFilter] = useState({ q: '', sort: 'newest', status: 'all' });
  const [undo, setUndo] = useState(null); // { job, i } just removed from saved
  const latest = useRef(0);
  const { saved, login, ready, syncError, retry, indexOf, save, remove, restore, setStatus } = useSavedJobs();

  // Opened from a link with a search in it: run it. The ref stops StrictMode's dev double-run from spending API quota twice.
  useEffect(() => {
    if (latest.current === 0 && form.title.trim()) search(form, false);
  }, []);

  // Back/Forward: show the search that address belongs to
  useEffect(() => {
    const onBack = () => {
      const query = searchFromUrl();
      setForm(query);
      if (query.title.trim()) return search(query, false);
      latest.current++; // back to the blank page: drop any search still in flight
      setResult(null);
      setError('');
      setLoading(false);
    };
    addEventListener('popstate', onBack);
    return () => removeEventListener('popstate', onBack);
  }, []);

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 10000);
    return () => clearTimeout(t);
  }, [undo]);

  const update = field => e => setForm(f => ({ ...f, [field]: e.target.value }));
  const updateFilter = field => e => setFilter(f => ({ ...f, [field]: e.target.value }));

  // push: a new search gets its own Back-button step; false when showing an address we're already on
  async function search(query = form, push = true) {
    const id = ++latest.current; // a slower, older search must not overwrite a newer one
    const url = '?' + new URLSearchParams(query);
    if (url !== location.search) history[push ? 'pushState' : 'replaceState'](null, '', url);
    setTab('results');
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/jobs?' + new URLSearchParams(query));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
      if (id === latest.current) setResult({ ...data, query });
    } catch (e) {
      if (id !== latest.current) return;
      setResult(null);
      setError(e instanceof TypeError ? "Couldn't reach the server. Check your internet connection." : e.message);
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }

  function widen() {
    const query = { ...result.query, window: wider(result.query.window) };
    setForm(query);
    search(query);
  }

  function toggleSave(job) {
    const i = indexOf(job);
    if (i < 0) return save(job);
    setUndo({ job: saved[i], i });
    remove(job);
  }

  const all = tab === 'results' ? result?.jobs || [] : saved;
  const shown = view(all, { ...filter, status: tab === 'saved' ? filter.status : 'all' });
  const showing = shown.length < all.length ? `Showing ${shown.length} of ` : '';

  function statusLine() {
    if (tab === 'saved') {
      if (!ready) return syncError ? '' : 'Loading saved jobs…';
      if (!saved.length) return 'No saved jobs yet. Tap the star on a job to keep it here and track your application.';
      return showing && `${showing}${plural(saved.length, 'saved job')}`;
    }
    if (loading) return 'Searching…';
    if (error) return error;
    if (!result) return '';
    const { query, jobs, cached, at } = result;
    const what = `"${query.title}" in ${COUNTRY[query.country]}`;
    if (!jobs.length) {
      return <>
        No jobs for {what} posted in the last {WINDOW[query.window]}.
        {wider(query.window) && (
          <button type="button" className="inline" onClick={widen}>Try the last {WINDOW[wider(query.window)]}</button>
        )}
      </>;
    }
    return `${showing}${plural(jobs.length, 'job')} for ${what} · last ${WINDOW[query.window]}`
      + (cached ? ` · updated ${ago(at)}` : '');
  }

  return (
    <>
      <header>
        <h1>
          Esha's Next Move
          {login === 'dev' && <span className="dev-badge" title="Signed in with the developer password: separate saved list">Dev</span>}
        </h1>
        <p>Find your next role in Doha and beyond</p>
      </header>
      <main>
        <form onSubmit={e => { e.preventDefault(); search(); }}>
          <label>Job title
            <input required maxLength={100} placeholder="e.g. Hospital Operations Manager" value={form.title} onChange={update('title')} />
          </label>
          <label>Country
            <select value={form.country} onChange={update('country')}>
              {COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
          <label>Posted within
            <select value={form.window} onChange={update('window')}>
              {WINDOWS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <button disabled={loading}>{loading ? 'Searching…' : 'Search'}</button>
        </form>

        <div className="tabs">
          <button type="button" aria-pressed={tab === 'results'} onClick={() => setTab('results')}>Results</button>
          <button type="button" aria-pressed={tab === 'saved'} onClick={() => setTab('saved')}>Saved ({ready ? saved.length : '…'})</button>
        </div>

        {syncError && (
          <p className="status error" role="alert">
            {syncError} Check your connection.
            <button type="button" className="inline" onClick={retry}>Try again</button>
          </p>
        )}

        {tab === 'saved' && saved.length > 0 && (
          <div className="chips" role="group" aria-label="Show saved jobs by status">
            {[['all', 'All'], ...STATUSES].map(([k, label]) => (
              <button type="button" key={k} aria-pressed={filter.status === k} onClick={() => setFilter(f => ({ ...f, status: k }))}>
                {label} <span className="count">{k === 'all' ? saved.length : saved.filter(s => statusOf(s) === k).length}</span>
              </button>
            ))}
          </div>
        )}

        {all.length > 0 && (
          <div className="toolbar">
            <input type="search" aria-label="Filter jobs" placeholder="Filter by title, company or place" value={filter.q} onChange={updateFilter('q')} />
            <label>Sort
              <select value={filter.sort} onChange={updateFilter('sort')}>
                <option value="newest">{tab === 'saved' ? 'Recently updated' : 'Newest'}</option>
                <option value="company">Company A–Z</option>
              </select>
            </label>
          </div>
        )}

        <p className={tab === 'results' && error && !loading ? 'status error' : 'status'} role="status">{statusLine()}</p>
        {tab === 'results' && !loading && result?.partial && (
          <p className="status warn">Some job sites didn't respond, so this list may be incomplete.</p>
        )}

        <div className={loading && tab === 'results' ? 'list loading' : 'list'} aria-busy={loading && tab === 'results'}>
          {shown.map(job => (
            <JobCard
              key={keyOf(job)}
              job={job}
              saved={tab === 'saved' || indexOf(job) >= 0}
              onToggleSave={() => toggleSave(job)}
              onStatus={tab === 'saved' ? status => setStatus(job, status) : undefined}
            />
          ))}
        </div>
      </main>

      <div className="toast-region" role="status">
        {undo && (
          <div className="toast">
            Removed from saved
            <button type="button" onClick={() => { restore(undo.job, undo.i); setUndo(null); }}>Undo</button>
          </div>
        )}
      </div>
    </>
  );
}
