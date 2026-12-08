import { useEffect, useState } from 'react';
import { BadgeCheck, Handshake, Inbox, X } from 'lucide-react';
import { ApiError } from './api/client';
import { candidateApi, companyApi } from './api/endpoints';
import type { HireRecord } from './api/types';
import { useAuth } from './auth/useAuth';
import { EmptyState, ErrorNotice, Loading } from './components/Feedback';

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function money(value: number | null | undefined): string {
  if (value == null) return '—';
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

function statusLabel(status: string): string {
  return status.toLowerCase().replace(/_/g, ' ');
}

/** Candidate: confirm or decline a hire. Company: read-only hire ledger with fees. */
export function Hires() {
  const { user } = useAuth();
  const isCompany = user?.role === 'COMPANY';
  const [hires, setHires] = useState<HireRecord[]>([]);
  const [totalFees, setTotalFees] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [joiningDates, setJoiningDates] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (isCompany ? companyApi.hires() : candidateApi.hires())
      .then((response) => {
        if (cancelled) return;
        setHires(response.hires);
        if ('totalFees' in response && typeof response.totalFees === 'number') {
          setTotalFees(response.totalFees);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load hires.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isCompany]);

  function replaceHire(updated: HireRecord) {
    setHires((current) => current.map((hire) => (hire.id === updated.id ? { ...hire, ...updated } : hire)));
  }

  async function confirmJoining(hire: HireRecord) {
    setBusyId(hire.id);
    setNotice(null);
    try {
      const raw = joiningDates[hire.id];
      const { hire: updated } = await candidateApi.confirmJoining(
        hire.id,
        raw ? new Date(raw).toISOString() : undefined,
      );
      replaceHire(updated);
      setNotice('Joining confirmed. The BestHire team will verify your hire next.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not confirm that hire.');
    } finally {
      setBusyId(null);
    }
  }

  async function declineHire(hire: HireRecord) {
    setBusyId(hire.id);
    setNotice(null);
    try {
      const { hire: updated } = await candidateApi.declineHire(hire.id);
      replaceHire(updated);
      setNotice('Hire declined. The company has been told you did not join.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not decline that hire.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="main">
      <header className="hero">
        <div className="hero-inner">
          <span className="hero-kicker"><Handshake size={13} /> {isCompany ? 'Your hires' : 'Offers'}</span>
          <h1 className="hero-title">{isCompany ? 'Hires' : 'Your offers'}</h1>
          <p className="hero-sub">
            {isCompany
              ? 'Every hire made through BestHire, with the fee owed per placement.'
              : 'When a company marks you hired, confirm your joining here to finish attribution.'}
          </p>
          {isCompany && (
            <p className="hero-sub">Total fees: <strong>{money(totalFees)}</strong></p>
          )}
        </div>
      </header>

      <div className="content">
        {notice && <div className="inline-notice">{notice}</div>}
        {loading && <Loading label="Loading hires…" />}
        {!loading && error && <ErrorNotice message={error} />}
        {!loading && !error && hires.length === 0 && (
          <EmptyState title={isCompany ? 'No hires yet' : 'No offers yet'}>
            <Inbox size={14} />{' '}
            {isCompany
              ? 'Mark a candidate hired from the Applications view and they appear here.'
              : 'A hire appears here once a company marks you hired through BestHire.'}
          </EmptyState>
        )}

        <div className="application-list">
          {hires.map((hire) => {
            const pending = hire.status === 'PENDING_CANDIDATE_CONFIRMATION';
            return (
              <article className="application-card" key={hire.id}>
                <div className="application-head">
                  <div>
                    <h2 className="application-name">
                      {hire.job?.title ?? 'Role'}
                      {isCompany && hire.candidate?.user?.name
                        ? ` — ${hire.candidate.user.name}`
                        : ''}
                    </h2>
                    <div className="company-meta">
                      <span>{hire.company?.name ?? 'Company'}</span>
                      {hire.application?.code && (
                        <>
                          <span>·</span>
                          <span className="mono">{hire.application.code}</span>
                        </>
                      )}
                      <span>·</span>
                      <span>created {formatDate(hire.createdAt)}</span>
                    </div>
                  </div>
                  <span className={`status-badge ${hire.status.toLowerCase()}`}>
                    {statusLabel(hire.status)}
                  </span>
                </div>

                <div className="application-stats">
                  <div>
                    <div className="field-label">Annual salary</div>
                    <div className="stat-value">{money(hire.annualSalary)}</div>
                  </div>
                  <div>
                    <div className="field-label">Fee</div>
                    <div className="stat-value">{money(hire.feeAmount)}</div>
                  </div>
                  <div>
                    <div className="field-label">Joining</div>
                    <div className="stat-value">{formatDate(hire.joiningDate)}</div>
                  </div>
                  {hire.candidateConfirmedAt && (
                    <div>
                      <div className="field-label">Confirmed</div>
                      <div className="stat-value">{formatDate(hire.candidateConfirmedAt)}</div>
                    </div>
                  )}
                </div>

                {isCompany && hire.salaryCheck && (
                  <p className="muted">
                    Salary flagged for review: {hire.salaryCheck}. BestHire verifies this before
                    invoicing.
                  </p>
                )}

                {!isCompany && pending && (
                  <div className="application-actions hire-actions">
                    <label className="hire-date">
                      Joining date
                      <input
                        type="date"
                        value={joiningDates[hire.id] ?? ''}
                        onChange={(event) =>
                          setJoiningDates((current) => ({ ...current, [hire.id]: event.target.value }))
                        }
                      />
                    </label>
                    <button
                      className="btn primary"
                      disabled={busyId === hire.id}
                      onClick={() => void confirmJoining(hire)}
                    >
                      <BadgeCheck size={12} /> I joined
                    </button>
                    <button
                      className="btn ghost"
                      disabled={busyId === hire.id}
                      onClick={() => void declineHire(hire)}
                    >
                      <X size={12} /> I didn&rsquo;t join
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
