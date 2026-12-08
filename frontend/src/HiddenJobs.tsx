import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Briefcase,
  Building2,
  Download,
  MapPin,
  Search,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { ApiError } from './api/client';
import { publicApi } from './api/endpoints';
import type { JobPost, WorkMode } from './api/types';
import { EmptyState, ErrorNotice, Loading } from './components/Feedback';
import { InferredSkill } from './components/InferredSkill';

const WORK_MODES: WorkMode[] = ['REMOTE', 'HYBRID', 'ONSITE'];

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function salaryLabel(job: JobPost): string {
  if (job.salaryLpm) return job.salaryLpm.label;
  if (job.salaryMin == null && job.salaryMax == null) return 'Salary not stated';
  const fmt = (n: number) => `₹${Math.round(n / 1000)}k`;
  if (job.salaryMin != null && job.salaryMax != null) return `${fmt(job.salaryMin)} – ${fmt(job.salaryMax)}`;
  return fmt((job.salaryMin ?? job.salaryMax) as number);
}

function excerpt(text: string, max = 220): string {
  const clean = text.replace(/[#*_>`]/g, '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export function HiddenJobs({ onApplyInChat }: { onApplyInChat?: (job: JobPost) => void }) {
  const [jobs, setJobs] = useState<JobPost[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [workMode, setWorkMode] = useState<WorkMode | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      setError(null);
      publicApi
        .jobs({ search: search.trim() || undefined, workMode, limit: 50 })
        .then((response) => {
          if (cancelled) return;
          setJobs(response.jobs);
          setTotal(response.total);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setError(err instanceof ApiError ? err.message : 'Could not load the job board.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search, workMode]);

  const grouped = useMemo(() => {
    const map = new Map<string, { companyName: string; jobs: JobPost[] }>();
    for (const job of jobs) {
      const key = job.company?.id ?? job.companyId;
      const entry = map.get(key);
      if (entry) entry.jobs.push(job);
      else map.set(key, { companyName: job.company?.name ?? 'Company', jobs: [job] });
    }
    return [...map.entries()].map(([id, value]) => ({ id, ...value }));
  }, [jobs]);

  return (
    <div className="main hidden-page">
      <header className="hero">
        <div className="hidden-hero">
          <div>
            <span className="no-job-pill"><span className="dot" /> Live board</span>
            <h1 className="hero-title">Hidden jobs</h1>
          </div>
          <div className="sent-widget">
            <div>
              <div className="sent-text"><strong>{total} open role{total === 1 ? '' : 's'}</strong></div>
              <div className="next">Published directly by hiring companies</div>
            </div>
          </div>
        </div>
      </header>

      <div className="hidden-content">
        <div className="filter-bar">
          <label className="board-search">
            <Search size={13} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, description or skill"
              aria-label="Search jobs"
            />
          </label>
          <button
            className={`filter-chip${workMode === '' ? ' active' : ''}`}
            onClick={() => setWorkMode('')}
          >
            <SlidersHorizontal size={13} /> All
          </button>
          {WORK_MODES.map((mode) => (
            <button
              key={mode}
              className={`filter-chip${workMode === mode ? ' active' : ''}`}
              onClick={() => setWorkMode(workMode === mode ? '' : mode)}
            >
              {mode[0] + mode.slice(1).toLowerCase()}
            </button>
          ))}
          <button
            className="filter-chip add"
            onClick={() => {
              // No CSV endpoint on the API; export exactly what is on screen.
              const header = 'company,title,workMode,location,salaryMin,salaryMax,slug';
              const rows = jobs.map((job) =>
                [
                  job.company?.name ?? '',
                  job.title,
                  job.workMode,
                  job.location ?? '',
                  job.salaryMin ?? '',
                  job.salaryMax ?? '',
                  job.slug,
                ]
                  .map((value) => `"${String(value).replace(/"/g, '""')}"`)
                  .join(','),
              );
              const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
              const url = URL.createObjectURL(blob);
              const anchor = document.createElement('a');
              anchor.href = url;
              anchor.download = 'besthire-jobs.csv';
              anchor.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download size={13} /> CSV
          </button>
        </div>

        {loading && <Loading label="Loading published roles…" />}
        {!loading && error && <ErrorNotice message={error} />}
        {!loading && !error && grouped.length === 0 && (
          <EmptyState title="No roles match those filters">
            Try a broader search or clear the work-mode filter.
          </EmptyState>
        )}

        <div className="company-list">
          {grouped.map((group) => {
            const first = group.jobs[0];
            return (
              <article className="company-card" key={group.id}>
                <div className="company-head">
                  <span className="company-mark">{initialsOf(group.companyName)}</span>
                  <div>
                    <h2 className="company-name">{group.companyName}</h2>
                    <div className="company-meta">
                      <span className="raised">
                        {group.jobs.length} open role{group.jobs.length === 1 ? '' : 's'}
                      </span>
                      <span>·</span>
                      <span>{first.company?.companySize === 'MNC' ? 'MNC' : 'Startup'}</span>
                      {first.company?.website && (
                        <>
                          <span>·</span>
                          <a className="src" href={first.company.website} target="_blank" rel="noreferrer">
                            Website <ArrowRight size={11} />
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                  <span className="board-count"><Briefcase size={13} /> {group.jobs.length}</span>
                </div>

                <p className="company-quote">&ldquo;{excerpt(first.description)}&rdquo;</p>

                {(first.inferredSkills ?? []).length > 0 && (
                  <div className="company-inferred">
                    <div className="field-label">Likely skills (inferred, no JD) · tap to add</div>
                    <div className="job-tags">
                      {(first.inferredSkills ?? []).slice(0, 6).map((skill) => (
                        <InferredSkill skill={skill} key={skill} />
                      ))}
                    </div>
                  </div>
                )}

                <div className="roles-label"><Sparkles size={11} /> Roles they named</div>
                <div className="roles">
                  {group.jobs.map((job) => (
                    <button className="role-pill" key={job.id} onClick={() => onApplyInChat?.(job)}>
                      {job.title}
                    </button>
                  ))}
                </div>

                <div className="company-grid">
                  <div>
                    <div className="field-label">Work mode</div>
                    <div className="chance-meter">
                      <span className="chance-value">{first.workMode.toLowerCase()}</span>
                      {first.location && (
                        <span className="chance-bar-note"><MapPin size={11} /> {first.location}</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="field-label">Compensation</div>
                    <div className="contact-row">
                      <Building2 size={13} />
                      <span>{salaryLabel(first)}</span>
                    </div>
                  </div>
                  <div className="company-grid-action">
                    <button className="btn" onClick={() => onApplyInChat?.(first)}>
                      <Sparkles size={13} /> View &amp; apply
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>

    </div>
  );
}
