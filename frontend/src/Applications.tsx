import { useEffect, useState } from 'react';
import { Briefcase, Check, Clock, Inbox, X } from 'lucide-react';
import { ApiError } from './api/client';
import { candidateApi } from './api/endpoints';
import type { Application, ApplicationDetail, CandidateInterest } from './api/types';
import { EmptyState, ErrorNotice, Loading } from './components/Feedback';

type Tab = 'applications' | 'interests';

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const CAN_WITHDRAW = (status: Application['status']): boolean =>
  status !== 'HIRED' && status !== 'WITHDRAWN';

export function Applications() {
  const [tab, setTab] = useState<Tab>('applications');
  const [applications, setApplications] = useState<Application[]>([]);
  const [interests, setInterests] = useState<CandidateInterest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ApplicationDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([candidateApi.applications(), candidateApi.interests()])
      .then(([apps, ints]) => {
        if (cancelled) return;
        setApplications(apps.applications);
        setInterests(ints.interests);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Could not load your activity.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function withdraw(application: Application) {
    setBusyId(application.id);
    setNotice(null);
    try {
      const { application: updated } = await candidateApi.withdraw(application.id);
      setApplications((current) =>
        current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      setNotice(`Withdrew application ${application.code}.`);
      if (detailId === application.id) setDetail(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not withdraw that application.');
    } finally {
      setBusyId(null);
    }
  }

  async function toggleDetail(application: Application) {
    if (detailId === application.id) {
      setDetailId(null);
      setDetail(null);
      return;
    }
    setDetailId(application.id);
    setDetail(null);
    setDetailBusy(true);
    try {
      const { application: full } = await candidateApi.applicationDetail(application.id);
      setDetail(full);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Could not load the application timeline.');
      setDetailId(null);
    } finally {
      setDetailBusy(false);
    }
  }

  return (
    <div className="main">
      <header className="hero">
        <div className="hero-inner">
          <span className="hero-kicker"><Briefcase size={13} /> Your activity</span>
          <h1 className="hero-title">Applications</h1>
          <p className="hero-sub">
            Every application and Yes/No signal you sent, in one place. Withdraw while a company is
            still reviewing.
          </p>
        </div>
      </header>

      <div className="content">
        <div className="filter-bar">
          <button
            className={`filter-chip${tab === 'applications' ? ' active' : ''}`}
            onClick={() => setTab('applications')}
          >
            Applications ({applications.length})
          </button>
          <button
            className={`filter-chip${tab === 'interests' ? ' active' : ''}`}
            onClick={() => setTab('interests')}
          >
            Interests ({interests.length})
          </button>
        </div>

        {notice && <div className="inline-notice">{notice}</div>}
        {loading && <Loading label="Loading your activity…" />}
        {!loading && error && <ErrorNotice message={error} />}

        {!loading && !error && tab === 'applications' && applications.length === 0 && (
          <EmptyState title="No applications yet">
            <Inbox size={14} /> Apply to a role from Chat and it shows up here.
          </EmptyState>
        )}

        {!loading && !error && tab === 'interests' && interests.length === 0 && (
          <EmptyState title="No interests yet">
            Mark a job Yes or No in Chat or Browse jobs to train your feed.
          </EmptyState>
        )}

        {!loading && !error && tab === 'applications' && (
          <div className="application-list">
            {applications.map((application) => (
              <article className="application-card" key={application.id}>
                <div className="application-head">
                  <div>
                    <h2 className="application-name">
                      {application.job?.title ?? 'Role'}
                    </h2>
                    <div className="company-meta">
                      <span>{application.job?.company?.name ?? 'Company'}</span>
                      <span>·</span>
                      <span className="mono">{application.code}</span>
                      <span>·</span>
                      <span>applied {formatDate(application.createdAt)}</span>
                    </div>
                  </div>
                  <span className={`status-badge ${application.status.toLowerCase()}`}>
                    {application.status.toLowerCase()}
                  </span>
                </div>

                <div className="application-stats">
                  <div>
                    <div className="field-label">Core fit</div>
                    <div className="stat-value">{application.coreScore}</div>
                  </div>
                  <div>
                    <div className="field-label">Proof</div>
                    <div className="stat-value">
                      {application.hasRelevantProof
                        ? 'relevant'
                        : application.proofIds.length > 0
                          ? 'generic'
                          : 'none'}
                    </div>
                  </div>
                  {application.assignmentUrl && (
                    <div>
                      <div className="field-label">Assignment</div>
                      <div className="stat-value">
                        <a href={application.assignmentUrl} target="_blank" rel="noreferrer">
                          submitted ↗
                        </a>
                      </div>
                    </div>
                  )}
                  {application.hire && (
                    <div>
                      <div className="field-label">Hire</div>
                      <div className="stat-value">
                        {application.hire.status.toLowerCase().replace(/_/g, ' ')}
                      </div>
                    </div>
                  )}
                </div>

                <div className="application-actions">
                  <button
                    className="btn ghost"
                    disabled={detailBusy && detailId === application.id}
                    onClick={() => void toggleDetail(application)}
                  >
                    <Clock size={12} />
                    {detailId === application.id ? 'Hide timeline' : 'Timeline'}
                  </button>
                  {CAN_WITHDRAW(application.status) && (
                    <button
                      className="btn ghost"
                      disabled={busyId === application.id}
                      onClick={() => void withdraw(application)}
                    >
                      <X size={12} /> Withdraw
                    </button>
                  )}
                </div>

                {detailId === application.id && (
                  <div className="application-timeline">
                    {detailBusy && <Loading label="Loading timeline…" />}
                    {!detailBusy && detail?.history && detail.history.length > 0 && (
                      <ul className="timeline-list">
                        {detail.history.map((entry) => (
                          <li key={entry.id}>
                            <span className="timeline-dot" />
                            <span className="timeline-text">
                              <strong>{(entry.toStatus ?? '').toLowerCase()}</strong>
                              {entry.note ? ` — ${entry.note}` : ''}
                            </span>
                            <span className="timeline-date">{formatDate(entry.createdAt)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {!detailBusy && (!detail?.history || detail.history.length === 0) && (
                      <p className="muted">No status changes recorded yet.</p>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}

        {!loading && !error && tab === 'interests' && (
          <div className="application-list">
            {interests.map((interest) => (
              <article className="application-card" key={interest.id}>
                <div className="application-head">
                  <div>
                    <h2 className="application-name">{interest.job.title}</h2>
                    <div className="company-meta">
                      <span>{interest.source === 'ONBOARDING_CHOICE' ? 'Onboarding choice' : 'Feed'}</span>
                      <span>·</span>
                      <span>{formatDate(interest.updatedAt)}</span>
                    </div>
                  </div>
                  <span className={`decision-badge ${interest.decision === 'YES' ? 'yes' : 'no'}`}>
                    {interest.decision === 'YES' ? (
                      <><Check size={11} /> Yes</>
                    ) : (
                      <><X size={11} /> No</>
                    )}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
