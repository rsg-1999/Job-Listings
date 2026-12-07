import { ago } from './ago.js';
import { STATUSES, statusOf } from './jobs.js';

// onStatus is only passed on the Saved tab, where the card also tracks application progress
export default function JobCard({ job, saved, onToggleSave, onStatus }) {
  const when = ago(job.posted);
  const status = statusOf(job);
  return (
    <article className="job">
      <div>
        <h3>
          {/^https?:\/\//.test(job.link)
            ? <a href={job.link} target="_blank" rel="noopener noreferrer">
                {job.title}<span className="ext" aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span>
              </a>
            : job.title}
        </h3>
        <div className="meta">
          {job.company && <span className="company">{job.company}</span>}
          {job.location && <span>{job.location}</span>}
          {job.via && <span>via {job.via}</span>}
        </div>
        {(when || onStatus) && (
          <div className="foot">
            {when && <span className="ago">Posted {when}</span>}
            {onStatus && <>
              <select className={'track ' + status} value={status} onChange={e => onStatus(e.target.value)} aria-label="Application status">
                {STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              {job.statusAt && <span>updated {ago(job.statusAt)}</span>}
            </>}
          </div>
        )}
      </div>
      <button
        type="button"
        className="star"
        onClick={onToggleSave}
        aria-pressed={saved}
        aria-label={saved ? 'Remove from saved jobs' : 'Save job'}
        title={saved ? 'Remove from saved jobs' : 'Save job'}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" />
        </svg>
      </button>
    </article>
  );
}
