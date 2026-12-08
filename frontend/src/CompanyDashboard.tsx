import { useEffect, useState } from 'react';
import { Check, Download, FileCheck2, FileText, Inbox, Sparkles } from 'lucide-react';
import { ApiError } from './api/client';
import { companyApi } from './api/endpoints';
import type { Application, ApplicationStatus, Company, JobPost } from './api/types';
import { CompanyProfileForm } from './components/CompanyProfileForm';
import { EmptyState, ErrorNotice, Loading } from './components/Feedback';
import { JobPublicLink } from './components/JobPublicLink';

const ALLOWED_TRANSITIONS: Record<ApplicationStatus, ApplicationStatus[]> = {
  APPLIED: ['SHORTLISTED', 'REJECTED'],
  SHORTLISTED: ['INTERVIEW', 'REJECTED', 'APPLIED'],
  INTERVIEW: ['OFFERED', 'REJECTED', 'SHORTLISTED'],
  OFFERED: ['REJECTED', 'INTERVIEW'],
  HIRED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

const STATUS_FILTERS: Array<ApplicationStatus | ''> = [
  '',
  'APPLIED',
  'SHORTLISTED',
  'INTERVIEW',
  'OFFERED',
  'HIRED',
  'REJECTED',
  'WITHDRAWN',
];

function candidateName(application: Application): string {
  return application.profileSnapshot?.candidate?.name ?? `Candidate ${application.code.slice(3, 6)}`;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function CompanyDashboard() {
  const [company, setCompany] = useState<Company | null>(null);
  const [needsProfile, setNeedsProfile] = useState(false);
  const [applications, setApplications] = useState<Application[]>([]);
  const [jobLinks, setJobLinks] = useState<JobPost[]>([]);
  const [statusFilter, setStatusFilter] = useState<ApplicationStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [hireFor, setHireFor] = useState<string | null>(null);
  const [resumeBusyId, setResumeBusyId] = useState<string | null>(null);  const [hireSalary, setHireSalary] = useState('');
  const [hireDate, setHireDate] = useState('');
  const [acceptFee, setAcceptFee] = useState(false);
  const [hireBusy, setHireBusy] = useState(false);
  const [hireError, setHireError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        try {
          const { company: loadedCompany } = await companyApi.profile();
          if (!cancelled) {
            setCompany(loadedCompany);
            setNeedsProfile(false);
          }
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            if (!cancelled) setNeedsProfile(true);
            return;
          }
          throw err;
        }
        const response = await companyApi.applications({
          status: statusFilter,
          limit: 50,
        });
        if (!cancelled) setApplications(response.applications);
        const jobsResponse = await companyApi.jobs({ status: 'PUBLISHED', limit: 50 });
        if (!cancelled) setJobLinks(jobsResponse.jobs);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Could not load applications.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [statusFilter]);

  async function moveApplication(application: Application, status: ApplicationStatus) {    setBusyId(application.id);
    try {
      const { application: updated } = await companyApi.updateApplicationStatus(
        application.id,
        status,
      );
      setApplications((current) =>
        current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update the application.');
    } finally {
      setBusyId(null);
    }
  }

  async function downloadResume(application: Application) {
    setResumeBusyId(application.id);
    setError(null);
    try {
      const { url } = await companyApi.applicationResume(application.id);
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not fetch that resume.');
    } finally {
      setResumeBusyId(null);
    }
  }

  async function markHired(application: Application) {
    const annualSalary = Number(hireSalary);
    if (!Number.isFinite(annualSalary) || annualSalary <= 0) {
      setHireError('Enter the annual salary as a positive number.');
      return;
    }
    setHireBusy(true);
    setHireError(null);
    try {
      const { hire } = await companyApi.hire(application.id, {
        annualSalary: Math.round(annualSalary),
        joiningDate: hireDate ? new Date(hireDate).toISOString() : undefined,
        acceptFee: true,
      });
      setApplications((current) =>
        current.map((item) =>
          item.id === application.id
            ? {
                ...item,
                status: 'HIRED',
                hire: {
                  id: hire.id,
                  status: hire.status,
                  feeAmount: hire.feeAmount,
                  annualSalary: hire.annualSalary,
                },
              }
            : item,
        ),
      );
      setHireFor(null);
      setHireSalary('');
      setHireDate('');
      setAcceptFee(false);
    } catch (err) {
      setHireError(err instanceof ApiError ? err.message : 'Could not mark that candidate hired.');
    } finally {
      setHireBusy(false);
    }
  }

  if (needsProfile) {
    return (
      <div className="main">
        <header className="hero">
          <div className="hero-inner">
            <span className="hero-kicker"><Sparkles size={13} /> Company</span>
            <h1 className="hero-title">Hiring, from the first proof</h1>
          </div>
        </header>
        <div className="content">
          <CompanyProfileForm
            onSaved={(saved) => {
              setCompany(saved);
              setNeedsProfile(false);
              setStatusFilter('');
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="main">
      <header className="hero">
        <div className="hero-inner">
          <span className="hero-kicker"><Sparkles size={13} /> {company?.name ?? 'Company'}</span>
          <h1 className="hero-title">Applications</h1>
          <p className="hero-sub">
            Ranked by core fit plus proof bonus. Shortlist, interview, offer, reject.
          </p>
        </div>
      </header>

      <div className="content">
        <div className="filter-bar">
          {STATUS_FILTERS.map((status) => (
            <button
              key={status || 'all'}
              className={`filter-chip${statusFilter === status ? ' active' : ''}`}
              onClick={() => setStatusFilter(status)}
            >
              {status === '' ? 'All' : status[0] + status.slice(1).toLowerCase()}
            </button>
          ))}
        </div>

        {jobLinks.length > 0 && (
          <div className="job-links-block">
            <div className="field-label">Your public job links</div>
            {jobLinks.map((job) => (
              <div className="job-link-row" key={job.id}>
                <span className="job-link-title">{job.title}</span>
                <JobPublicLink slug={job.slug} />
              </div>
            ))}
          </div>
        )}

        {loading && <Loading label="Loading applications…" />}
        {!loading && error && <ErrorNotice message={error} />}
        {!loading && !error && applications.length === 0 && (
          <EmptyState title="Nothing here yet">
            <Inbox size={14} /> Applications show up as candidates apply to your published jobs.
          </EmptyState>
        )}

        <div className="application-list">
          {applications.map((application) => (
            <article className="application-card" key={application.id}>
              <div className="application-head">
                <div>
                  <h2 className="application-name">{candidateName(application)}</h2>
                  <div className="company-meta">
                    <span>{application.job?.title ?? 'Role'}</span>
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

              {application.resumeFileName && (
                <div className="application-resume">
                  <FileText size={13} />
                  <span className="application-resume-name">{application.resumeFileName}</span>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={resumeBusyId === application.id}
                    onClick={() => void downloadResume(application)}
                  >
                    <Download size={12} />
                    {resumeBusyId === application.id ? 'Preparing…' : 'Download resume'}
                  </button>
                </div>
              )}

              <div className="application-stats">
                <div>
                  <div className="field-label">Priority</div>
                  <div className="stat-value">{application.priorityScore}</div>
                </div>
                <div>
                  <div className="field-label">Core fit</div>
                  <div className="stat-value">{application.coreScore}</div>
                </div>
                <div>
                  <div className="field-label">Proof</div>
                  <div className="stat-value">
                    {application.hasRelevantProof ? (
                      <span className="proof-yes"><FileCheck2 size={13} /> relevant</span>
                    ) : application.proofIds.length > 0 ? (
                      'generic'
                    ) : (
                      'none'
                    )}
                  </div>
                </div>
                {application.assignmentUrl && (
                  <div>
                    <div className="field-label">Assignment</div>
                    <div className="stat-value">
                      <a href={application.assignmentUrl} target="_blank" rel="noreferrer">
                        submission ↗
                      </a>
                    </div>
                  </div>
                )}
                {application.hire && (
                  <div>
                    <div className="field-label">Hire</div>
                    <div className="stat-value">{application.hire.status.toLowerCase().replace(/_/g, ' ')}</div>
                  </div>
                )}
              </div>

              {ALLOWED_TRANSITIONS[application.status].length > 0 && (
                <div className="application-actions">
                  {ALLOWED_TRANSITIONS[application.status].map((next) => (
                    <button
                      key={next}
                      className={`btn${next === 'REJECTED' ? ' ghost' : ''}`}
                      disabled={busyId === application.id}
                      onClick={() => void moveApplication(application, next)}
                    >
                      <Check size={12} /> Move to {next.toLowerCase()}
                    </button>
                  ))}
                  {!application.hire && application.status === 'OFFERED' && (
                    <button
                      className="btn gold"
                      onClick={() => {
                        setHireFor(hireFor === application.id ? null : application.id);
                        setHireError(null);
                        setAcceptFee(false);
                      }}
                    >
                      <FileCheck2 size={12} /> Mark hired
                    </button>
                  )}
                </div>
              )}

              {hireFor === application.id && (
                <div className="hire-form">
                  <div className="field-label">Hire {candidateName(application)}</div>
                  <div className="hire-fields">
                    <label className="auth-field">
                      Annual salary
                      <input
                        type="number"
                        min={1}
                        placeholder="e.g. 120000"
                        value={hireSalary}
                        onChange={(event) => setHireSalary(event.target.value)}
                      />
                    </label>
                    <label className="auth-field">
                      Joining date (optional)
                      <input
                        type="date"
                        value={hireDate}
                        onChange={(event) => setHireDate(event.target.value)}
                      />
                    </label>
                  </div>
                  <p className="muted">
                    Placement fee: 10% of the annual salary
                    {Number(hireSalary) > 0
                      ? ` = ₹${Math.round((Number(hireSalary) * 10) / 100).toLocaleString('en-IN')}`
                      : ''}
                    . The candidate must confirm joining before BestHire verifies the hire.
                  </p>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={acceptFee}
                      onChange={(event) => setAcceptFee(event.target.checked)}
                    />
                    <span>I accept the 10% placement fee for this hire.</span>
                  </label>
                  {hireError && <p className="auth-error">{hireError}</p>}
                  <div className="row-gap">
                    <button
                      className="btn primary"
                      disabled={hireBusy || !acceptFee}
                      onClick={() => void markHired(application)}
                    >
                      {hireBusy ? 'Saving…' : 'Confirm hire'}
                    </button>
                    <button className="btn ghost" onClick={() => setHireFor(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
