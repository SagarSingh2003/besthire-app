import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { ApiError } from './api/client';
import { publicApi } from './api/endpoints';
import type { JobPost, User } from './api/types';
import { BrandMark } from './ui';

type Props = {
  slug: string;
  user: User | null;
  /** No account yet: hand off to the candidate signup page. */
  onSignup: () => void;
  /** Leave the public page (logo / "go to app"). */
  onHome: () => void;
  /** Signed-in candidate: hand the application to the chat agent. */
  onApplyInChat: (job: JobPost) => void;
};

function initialsOf(name: string | undefined): string {
  if (!name) return 'BH';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/** Light markdown cleanup for the JD body (keeps the text, drops the syntax). */
function plainText(markdown: string): string {
  return markdown
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/**
 * Public, auth-free job page at /jobs/:slug. Applying while signed out sends
 * the visitor to candidate signup; a signed-in candidate applies through chat.
 */
export function PublicJob({ slug, user, onSignup, onHome, onApplyInChat }: Props) {
  const [job, setJob] = useState<JobPost | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    publicApi
      .job(slug)
      .then(({ job: found }) => {
        if (!cancelled) setJob(found);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Could not load this job.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  function apply() {
    if (!user) onSignup();
    else if (job) onApplyInChat(job);
  }

  const canApply = !user || user.role === 'CANDIDATE';
  const assignment = job?.assignment ?? null;

  return (
    <div className="public-page">
      <header className="public-top">
        <button type="button" className="public-brand" onClick={onHome}>
          <span className="brand-mark rose"><BrandMark size={22} /></span>
          BestHire
        </button>
        {user ? (
          <button type="button" className="btn ghost" onClick={onHome}>Go to app</button>
        ) : (
          <span className="choices-email">Public job page</span>
        )}
      </header>

      <main className="public-card">
        {loading && <span className="spinner" />}
        {!loading && error && (
          <div className="public-empty">
            <p className="auth-error">{error}</p>
            <button type="button" className="btn ghost" onClick={onHome}>Back to BestHire</button>
          </div>
        )}

        {!loading && job && (
          <>
            <div className="public-head">
              <span className="job-logo">{initialsOf(job.company?.name)}</span>
              <div>
                <h1 className="serif public-title">{job.title}</h1>
                <div className="job-company">
                  {job.company?.name ?? 'Company'} · {job.workMode.toLowerCase()}
                  {job.location ? ` · ${job.location}` : ''}
                </div>
              </div>
            </div>

            <div className="job-tags">
              <span className="tag mint">{job.workMode}</span>
              {job.skills.map((skill, index) => (
                <span className={`tag ${['gold', 'rose', 'mint'][index % 3]}`} key={skill}>{skill}</span>
              ))}
              {(job.inferredSkills ?? []).map((skill) => (
                <span className="tag inferred" key={skill}>{skill} · inferred</span>
              ))}
              {job.source === 'SCRAPED' && <span className="tag gold">Scraped</span>}
            </div>

            <div className="jd-facts">
              <div><span>Pay</span><strong>{job.salaryLpm?.label ?? 'Not stated'}</strong></div>
              <div><span>Type</span><strong>{job.workMode[0] + job.workMode.slice(1).toLowerCase()}</strong></div>
              {job.location && <div><span>Location</span><strong>{job.location}</strong></div>}
              <div>
                <span>Posted</span>
                <strong>{new Date(job.createdAt).toLocaleDateString()}</strong>
              </div>
            </div>

            {assignment && (
              <div className="assignment-card">
                <div className="field-label">Assignment (required to apply)</div>
                <p className="assignment-text">{assignment}</p>
              </div>
            )}

            <div className="public-body">{plainText(job.description)}</div>

            <div className="public-actions">
              {canApply ? (
                <button type="button" className="btn gold" onClick={apply}>
                  Apply for this role <ArrowRight size={14} />
                </button>
              ) : (
                <p className="muted">
                  You&rsquo;re signed in as a {user.role.toLowerCase()} account. Sign in as a candidate to apply.
                </p>
              )}
              {!user && (
                <p className="public-note">You&rsquo;ll create a candidate account first — it takes a minute.</p>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
