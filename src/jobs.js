// Application progress for saved jobs; old saved jobs without a status count as 'saved'
export const STATUSES = [
  ['saved', 'Not applied'], ['applied', 'Applied'], ['interview', 'Interviewing'], ['offer', 'Offer'], ['rejected', 'Rejected'],
];
export const statusOf = job => job.status || 'saved';

// What the list shows: status filter, then every typed word must appear in title/company/location, then sort
export function view(jobs, { q = '', sort = 'newest', status = 'all' } = {}) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const time = job => Date.parse(job.statusAt || job.posted) || 0;
  return jobs
    .filter(job => status === 'all' || statusOf(job) === status)
    .filter(job => {
      const text = [job.title, job.company, job.location].join(' ').toLowerCase();
      return words.every(w => text.includes(w));
    })
    .sort(sort === 'company'
      ? (a, b) => (a.company || '').localeCompare(b.company || '')
      : (a, b) => time(b) - time(a));
}
