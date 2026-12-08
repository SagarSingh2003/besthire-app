import { useEffect, useState } from 'react';
import { Check, Info, MapPin, SkipForward, Sparkles, ThumbsUp } from 'lucide-react';
import { ApiError } from './api/client';
import { candidateApi } from './api/endpoints';
import type { Completeness, FeedItem, FeedResponse, JobPost } from './api/types';
import { EmptyState, ErrorNotice, Loading } from './components/Feedback';
import { InferredSkill } from './components/InferredSkill';
import { Ring } from './ui';

function companyInitials(name: string | undefined): string {
  if (!name) return 'BH';
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function Dashboard({
  onApplyInChat,
}: {
  onApplyInChat?: (job: JobPost) => void;
}) {
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [completeness, setCompleteness] = useState<Completeness | null>(null);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [interestBusy, setInterestBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [feedResponse, completenessResponse] = await Promise.all([
        candidateApi.feed({ limit: 10 }),
        candidateApi.completeness(),
      ]);
      setFeed(feedResponse);
      setCompleteness(completenessResponse);
      setIndex(0);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load jobs.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  // In-house postings first (the business fills its own jobs first), then best fit;
  // exploration picks last within each tier.
  const items: FeedItem[] = feed
    ? [...feed.items].sort(
        (a, b) =>
          Number((b.job.source ?? 'INHOUSE') === 'INHOUSE') -
            Number((a.job.source ?? 'INHOUSE') === 'INHOUSE') ||
          Number(a.exploration) - Number(b.exploration) ||
          b.fit.score - a.fit.score,
      )
    : [];
  const item: FeedItem | undefined = items[index];

  function advance(message: string) {
    setNotice(message);
    setIndex((current) => current + 1);
  }

  async function sendInterest(decision: 'YES' | 'NO') {
    if (!item) return;
    setInterestBusy(true);
    try {
      await candidateApi.setInterest(item.job.id, decision);
      advance(
        decision === 'YES'
          ? `Marked interested in ${item.job.title}.`
          : `Skipped ${item.job.title}.`,
      );
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Could not save that choice.');
    } finally {
      setInterestBusy(false);
    }
  }

  return (
    <div className="main dashboard-page">
      <header className="hero">
        <div className="hero-inner">
          <span className="hero-kicker">
            <Sparkles size={13} /> {feed ? `${feed.total} matched role${feed.total === 1 ? '' : 's'}` : 'Matched for you'}
          </span>
          <h1 className="hero-title">Browse jobs</h1>
          <p className="hero-sub">
            Your best new roles, ranked on skills, work mode, compensation and proof of work.
          </p>
          <p className="hero-sub">Apply with proof, mark interest, or skip. Every choice sharpens the feed.</p>
        </div>
      </header>

      <div className="content">
        <div className="toolbar">
          <span className="autopilot-pill static">
            <Sparkles size={13} />
            {feed?.meta.geminiUsed ? 'AI reranked feed' : 'Matched feed'}
          </span>
          <button className="icon-btn" aria-label="How ranking works" title="Core fit score + proof bonus, then a diversity pass.">
            <Info size={15} />
          </button>
          <div className="toolbar-spacer" />
          <Ring
            value={completeness?.percent ?? 0}
            size={30}
            stroke={3}
            label={`${completeness?.percent ?? 0}%`}
            labelSize={8}
          />
        </div>

        {notice && <div className="inline-notice">{notice}</div>}

        {loading && <Loading label="Ranking jobs against your profile…" />}
        {!loading && error && <ErrorNotice message={error} onRetry={() => void load()} />}

        {!loading && !error && feed && !item && (
          <EmptyState title="No more jobs right now">
            You have seen everything in this batch. New roles appear as companies publish them.
          </EmptyState>
        )}

        {!loading && !error && item && (
          <>
            <article className="job-card">
              <div className="job-head">
                <span className={`job-logo tint-${index % 3}`}>{companyInitials(item.job.company?.name)}</span>
                <div>
                  <h2 className="job-title">{item.job.title}</h2>
                  <div className="job-company">
                    {item.job.company?.name ?? 'Company'} · {item.job.workMode.toLowerCase()}
                    {item.job.location ? (
                      <>
                        {' '}· <MapPin size={11} /> {item.job.location}
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="job-head-right">
                  <span className={`fit-badge ${item.fit.level.toLowerCase()}`}>
                    {item.fit.level} fit · {item.fit.score}
                  </span>
                </div>
              </div>

              <div className="job-tags">
                <span className="tag mint">{item.job.workMode}</span>
                {item.job.skills.slice(0, 4).map((skill, skillIndex) => (
                  <span className={`tag ${['gold', 'rose', 'mint'][skillIndex % 3]}`} key={skill}>{skill}</span>
                ))}
                {item.exploration && <span className="tag gold">Exploration</span>}
                {item.alreadyApplied && <span className="tag rose">Applied</span>}
                {item.job.source === 'SCRAPED' && <span className="tag gold">Scraped</span>}
                {(item.job.inferredSkills ?? []).slice(0, 2).map((skill) => (
                  <InferredSkill skill={skill} key={skill} onAdded={() => void load()} />
                ))}
              </div>

              <div className="job-actions">
                <button
                  className="btn gold"
                  disabled={interestBusy}
                  onClick={() => void sendInterest('YES')}
                >
                  <ThumbsUp size={14} /> Interested
                </button>
                <button
                  className="btn ghost skip"
                  disabled={interestBusy}
                  onClick={() => void sendInterest('NO')}
                >
                  <SkipForward size={14} /> Skip
                </button>
                {index < (feed?.items.length ?? 0) - 1 && (
                  <button className="btn ghost" onClick={() => setIndex((current) => current + 1)}>
                    Next pick
                  </button>
                )}
              </div>
            </article>

            <div className="composer-wrap">
              <aside className="composer-rail">
                <h2 className="serif">Send it with proof</h2>
                <p>Why this one ranks where it does</p>
                <ul className="quick-list">
                  {item.fit.reasons.slice(0, 4).map((reason) => (
                    <li key={reason}><Check size={13} /> {reason}</li>
                  ))}
                  {item.fit.gaps.slice(0, 2).map((gap) => (
                    <li className="gap" key={gap}>{gap}</li>
                  ))}
                </ul>
                {completeness && completeness.missing.length > 0 && (
                  <div className="rail-note">
                    <strong>Profile at {completeness.percent}%</strong>
                    <p>Missing: {completeness.missing.map((m) => m.label).join(', ')}</p>
                  </div>
                )}
              </aside>

              <section className="composer">
                <div className="apply-in-chat">
                  <h3 className="serif">Apply in chat</h3>
                  <p className="muted">
                    BestHire AI checks your profile, asks for anything missing, and sends the
                    application for you.
                  </p>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => onApplyInChat?.(item.job)}
                  >
                    <Sparkles size={14} /> Apply to {item.job.title} in chat
                  </button>
                </div>
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
