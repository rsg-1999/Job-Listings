import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recent, dedupe, cleanSaved, loginFor } from './server.js';
import { ago } from './src/ago.js';
import { view } from './src/jobs.js';

test('view filters by status and words, sorts, and leaves the list alone', () => {
  const jobs = [
    { title: 'Data Analyst', company: 'QNB', location: 'Doha', posted: '2026-12-01T00:00:00Z' },
    { title: 'Data Engineer', company: 'Ooredoo', location: 'Lusail', status: 'applied', statusAt: '2026-12-05T00:00:00Z' },
    { title: 'Nurse', company: 'Aster', location: 'Doha', status: 'offer' },
  ];
  const titles = list => list.map(j => j.title);
  assert.deepEqual(titles(view(jobs)), ['Data Engineer', 'Data Analyst', 'Nurse']); // newest, undated last
  assert.deepEqual(titles(view(jobs, { sort: 'company' })), ['Nurse', 'Data Engineer', 'Data Analyst']);
  assert.deepEqual(titles(view(jobs, { q: 'data DOHA' })), ['Data Analyst']);
  assert.deepEqual(titles(view(jobs, { status: 'saved' })), ['Data Analyst']); // no status means not applied yet
  assert.deepEqual(titles(view(jobs, { status: 'offer' })), ['Nurse']);
  assert.equal(jobs[0].title, 'Data Analyst');
});

test('ago shows nothing for missing dates instead of "1970"', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  assert.equal(ago(null, now), '');
  assert.equal(ago('garbage', now), '');
  assert.equal(ago('2026-12-07T09:00:00Z', now), '3h ago');
  assert.equal(ago('2026-12-04T12:00:00Z', now), '3d ago');
});

test('recent keeps only jobs inside the time window', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const jobs = [
    { posted: '2026-12-07T01:00:00Z' }, // 11h old
    { posted: '2026-12-05T12:00:00Z' }, // 48h old
    { posted: 'garbage' },
  ];
  assert.equal(recent(jobs, 'today', now).length, 1);
  assert.equal(recent(jobs, '3days', now).length, 2);
});

test('loginFor picks the list from the password and refuses everything else', () => {
  const basic = pw => 'Basic ' + Buffer.from('anyone:' + pw).toString('base64');
  const both = { APP_PASSWORD: 'her-pw', DEV_PASSWORD: 'dev:pw' };
  assert.equal(loginFor(basic('her-pw'), both), 'esha');
  assert.equal(loginFor(basic('dev:pw'), both), 'dev'); // colons in a password still work
  assert.equal(loginFor(basic('wrong'), both), null);
  assert.equal(loginFor(basic(''), { APP_PASSWORD: 'her-pw' }), null); // unset dev password isn't a blank one
  assert.equal(loginFor(undefined, both), null);
  assert.equal(loginFor(undefined, {}), 'esha'); // no passwords: open, locally
});

test('cleanSaved keeps only known text fields and rejects non-lists', () => {
  const [job] = cleanSaved([{ title: 'Nurse', status: 'applied', posted: null, link: 7, evil: '<script>' }]);
  assert.deepEqual(job, { title: 'Nurse', status: 'applied' });
  assert.equal(cleanSaved([{ title: 'x'.repeat(5000) }])[0].title.length, 2000);
  assert.throws(() => cleanSaved({ title: 'Nurse' }));
  assert.throws(() => cleanSaved(Array(2001).fill({})));
});

test('dedupe drops same title + company, case-insensitive', () => {
  const jobs = [
    { title: 'Data Analyst', company: 'QNB' },
    { title: 'data analyst', company: 'qnb' },
    { title: 'Data Analyst', company: 'Ooredoo' },
  ];
  assert.equal(dedupe(jobs).length, 2);
});
