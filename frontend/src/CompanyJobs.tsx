import { useEffect, useState, type FormEvent } from 'react';
import { Briefcase, Check, MapPin, Plus, Sparkles, X } from 'lucide-react';
import { ApiError } from './api/client';
import { companyApi } from './api/endpoints';
import type { Company, JobPost, WorkMode } from './api/types';
import { CompanyProfileForm } from './components/CompanyProfileForm';
import { ExperienceRangeSlider } from './components/ExperienceRangeSlider';
import { EmptyState, ErrorNotice, Loading } from './components/Feedback';
import { JobPublicLink } from './components/JobPublicLink';
import { Toggle } from './ui';

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function salaryLabel(job: JobPost): string {
  if (job.salaryLpm) return job.salaryLpm.label;
  if (job.salaryMin == null && job.salaryMax == null) return 'Salary not stated';
  const fmt = (n: number) => `₹${Math.round(n / 1000)}k`;
  return job.salaryMin != null && job.salaryMax != null
    ? `${fmt(job.salaryMin)} – ${fmt(job.salaryMax)}`
    : fmt((job.salaryMin ?? job.salaryMax) as number);
}

export function CompanyJobs() {
  const [company, setCompany] = useState<Company | null>(null);
  const [needsProfile, setNeedsProfile] = useState(false);
  const [jobs, setJobs] = useState<JobPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [skills, setSkills] = useState('');
  const [workMode, setWorkMode] = useState<WorkMode>('REMOTE');
  const [location, setLocation] = useState('');
  const [salaryMin, setSalaryMin] = useState('');
  const [salaryMax, setSalaryMax] = useState('');
  const [experienceLevel, setExperienceLevel] = useState('');
  const [experienceRangeEnabled, setExperienceRangeEnabled] = useState(false);
  const [experienceMin, setExperienceMin] = useState(0);
  const [experienceMax, setExperienceMax] = useState(10);
  const [publishNow, setPublishNow] = useState(true);
  const [assignmentEnabled, setAssignmentEnabled] = useState(false);
  const [assignment, setAssignment] = useState('');
  const [assignmentComment, setAssignmentComment] = useState('');
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  // Editing the assignment of an already-posted job.
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [editAssignment, setEditAssignment] = useState('');
  const [editComment, setEditComment] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function loadCompany(): Promise<boolean> {
    try {
      const { company: loaded } = await companyApi.profile();
      setCompany(loaded);
      setNeedsProfile(false);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNeedsProfile(true);
        return false;
      }
      throw err;
    }
  }

  async function loadJobs() {
    setLoading(true);
    setError(null);
    try {
      const hasCompany = await loadCompany();
      if (!hasCompany) return;
      const response = await companyApi.jobs({ limit: 50 });
      setJobs(response.jobs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your jobs.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadJobs();
  }, []);

  async function setStatus(job: JobPost, action: 'publish' | 'close') {
    setBusyId(job.id);
    try {
      const { job: updated } =
        action === 'publish' ? await companyApi.publishJob(job.id) : await companyApi.closeJob(job.id);
      setJobs((current) => current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update the job.');
    } finally {
      setBusyId(null);
    }
  }

  async function generateAssignment() {
    setAssignmentBusy(true);
    setAssignmentError(null);
    try {
      const { assignment: generated } = await companyApi.generateAssignment({
        title: title.trim(),
        description: description.trim(),
        skills: skills.split(',').map((skill) => skill.trim()).filter(Boolean),
        comment: assignmentComment.trim() || undefined,
      });
      setAssignment(generated);
    } catch (err) {
      setAssignmentError(err instanceof ApiError ? err.message : 'Could not generate an assignment.');
    } finally {
      setAssignmentBusy(false);
    }
  }

  function assignmentOf(job: JobPost): string | null {
    return job.assignment ?? null;
  }

  function startEditAssignment(job: JobPost) {
    setEditingJobId(job.id);
    setEditAssignment(assignmentOf(job) ?? '');
    setEditComment('');
    setEditError(null);
  }

  async function regenerateAssignmentFor(job: JobPost) {
    setEditBusy(true);
    setEditError(null);
    try {
      const { assignment: generated } = await companyApi.generateAssignment({
        title: job.title,
        description: job.description,
        skills: job.skills,
        comment: editComment.trim() || undefined,
      });
      setEditAssignment(generated);
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Could not generate an assignment.');
    } finally {
      setEditBusy(false);
    }
  }

  async function saveAssignment(job: JobPost) {
    setEditBusy(true);
    setEditError(null);
    try {
      const { job: updated } = await companyApi.updateJob(job.id, {
        assignment: editAssignment.trim() || null,
      });
      setJobs((current) =>
        current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
      );
      setEditingJobId(null);
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Could not save the assignment.');
    } finally {
      setEditBusy(false);
    }
  }

  async function createJob(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (assignmentEnabled && !assignment.trim()) {
      setFormError('Generate or write the assignment, or switch it off.');
      return;
    }
    setSaving(true);
    try {
      const { job } = await companyApi.createJob({
        title,
        description,
        skills: skills.split(',').map((skill) => skill.trim()).filter(Boolean),
        workMode,
        location: location.trim() || null,
        salaryMin: salaryMin ? Number(salaryMin) : null,
        salaryMax: salaryMax ? Number(salaryMax) : null,
        experienceLevel: experienceLevel.trim() || null,
        experienceMin: experienceRangeEnabled ? experienceMin : null,
        experienceMax: experienceRangeEnabled ? experienceMax : null,
        status: publishNow ? 'PUBLISHED' : 'DRAFT',
        // A compulsory assignment: candidates must submit a link before applying.
        assignment: assignmentEnabled && assignment.trim() ? assignment.trim() : null,
      });
      setJobs((current) => [job, ...current]);
      setShowForm(false);
      setTitle('');
      setDescription('');
      setSkills('');
      setWorkMode('REMOTE');
      setLocation('');
      setSalaryMin('');
      setSalaryMax('');
      setExperienceLevel('');
      setExperienceRangeEnabled(false);
      setExperienceMin(0);
      setExperienceMax(10);
      setPublishNow(true);
      setAssignmentEnabled(false);
      setAssignment('');
      setAssignmentComment('');
      setAssignmentError(null);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Could not create the job.');
    } finally {
      setSaving(false);
    }
  }

  if (needsProfile) {
    return (
      <div className="main">
        <header className="hero">
          <div className="hero-inner">
            <span className="hero-kicker"><Sparkles size={13} /> Company</span>
            <h1 className="hero-title">Post your first role</h1>
          </div>
        </header>
        <div className="content">
          <CompanyProfileForm
            onSaved={(saved) => {
              setCompany(saved);
              setNeedsProfile(false);
              void loadJobs();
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
          <h1 className="hero-title">Posted jobs</h1>
          <p className="hero-sub">Drafts stay private. Published jobs hit the public board and the feed.</p>
        </div>
      </header>

      <div className="content">
        <div className="toolbar">
          <span className="autopilot-pill static">
            <Briefcase size={13} /> {jobs.length} job{jobs.length === 1 ? '' : 's'}
          </span>
          <div className="toolbar-spacer" />
          <button className="btn primary" onClick={() => setShowForm((current) => !current)}>
            {showForm ? <X size={14} /> : <Plus size={14} />}
            {showForm ? 'Cancel' : 'Post a job'}
          </button>
        </div>

        {showForm && (
          <form className="panel-form" onSubmit={createJob}>
            <div className="form-grid">
              <label className="auth-field form-span">
                <span>Title</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} required placeholder="Backend Engineer" />
              </label>
              <label className="auth-field form-span">
                <span>Description</span>
                <textarea
                  rows={5}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                  placeholder="What will this person own?"
                />
              </label>
              <label className="auth-field">
                <span>Required skills (comma separated)</span>
                <input value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Go, Postgres, APIs" />
              </label>
              <label className="auth-field">
                <span>Work mode</span>
                <select value={workMode} onChange={(e) => setWorkMode(e.target.value as WorkMode)}>
                  <option value="REMOTE">Remote</option>
                  <option value="HYBRID">Hybrid</option>
                  <option value="ONSITE">Onsite</option>
                </select>
              </label>
              <label className="auth-field">
                <span>Location</span>
                <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Bengaluru, India" />
              </label>
              <label className="auth-field">
                <span>Experience level</span>
                <input value={experienceLevel} onChange={(e) => setExperienceLevel(e.target.value)} placeholder="MID" />
              </label>
              <label className="auth-field">
                <span>Salary min (₹ per year)</span>
                <input type="number" min={0} value={salaryMin} onChange={(e) => setSalaryMin(e.target.value)} placeholder="1200000" />
              </label>
              <label className="auth-field">
                <span>Salary max (₹ per year)</span>
                <input type="number" min={0} value={salaryMax} onChange={(e) => setSalaryMax(e.target.value)} placeholder="2400000" />
              </label>

              <div className="assignment-block form-span">
                <div className="assignment-head">
                  <div>
                    <strong>Preferred experience range?</strong>
                    <p>Candidates outside this range are hidden from their feed.</p>
                  </div>
                  <Toggle
                    on={experienceRangeEnabled}
                    onChange={setExperienceRangeEnabled}
                    label={experienceRangeEnabled ? 'Yes' : 'No'}
                  />
                </div>
                {experienceRangeEnabled && (
                  <ExperienceRangeSlider
                    min={0}
                    max={20}
                    step={0.5}
                    valueMin={experienceMin}
                    valueMax={experienceMax}
                    onChange={(min, max) => {
                      setExperienceMin(min);
                      setExperienceMax(max);
                    }}
                  />
                )}
              </div>
              <label className="check-row form-span">
                <input type="checkbox" checked={publishNow} onChange={(e) => setPublishNow(e.target.checked)} />
                <span>Publish immediately</span>
              </label>

              <div className="assignment-block form-span">
                <div className="assignment-head">
                  <div>
                    <strong>Filter candidates with an assignment?</strong>
                    <p>Required when enabled: candidates can&rsquo;t apply until they attach proof of the assignment.</p>
                  </div>
                  <Toggle
                    on={assignmentEnabled}
                    onChange={setAssignmentEnabled}
                    label={assignmentEnabled ? 'Yes' : 'No'}
                  />
                </div>

                {assignmentEnabled && (
                  <>
                    <textarea
                      rows={7}
                      value={assignment}
                      onChange={(event) => setAssignment(event.target.value)}
                      placeholder="Generate one below, or write the assignment yourself…"
                    />
                    <div className="assignment-row">
                      <input
                        value={assignmentComment}
                        maxLength={500}
                        onChange={(event) => setAssignmentComment(event.target.value)}
                        placeholder="Optional: how should we tweak it?"
                      />
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={assignmentBusy || !title.trim() || !description.trim()}
                        onClick={() => void generateAssignment()}
                      >
                        {assignmentBusy ? 'Generating…' : assignment ? 'Regenerate' : 'Generate'}
                      </button>
                    </div>
                    {assignmentError && <p className="auth-error">{assignmentError}</p>}
                    <p className="field-hint">
                      Review it before saving - candidates see this text exactly. The tweak note is
                      only sent to the generator.
                    </p>
                  </>
                )}
              </div>
            </div>

            {formError && <p className="auth-error">{formError}</p>}

            <button className="btn primary" type="submit" disabled={saving}>
              {saving ? 'Creating…' : 'Create job'}
            </button>
          </form>
        )}

        {loading && <Loading label="Loading your jobs…" />}
        {!loading && error && <ErrorNotice message={error} onRetry={() => void loadJobs()} />}
        {!loading && !error && jobs.length === 0 && (
          <EmptyState title="No jobs yet">Post one above and it will appear here.</EmptyState>
        )}

        <div className="company-list">
          {jobs.map((job) => (
            <article className="company-card job-admin-card" key={job.id}>
              <div className="company-head">
                <span className="company-mark"><Briefcase size={16} /></span>
                <div>
                  <h2 className="company-name">{job.title}</h2>
                  <div className="company-meta">
                    <span className={`status-badge ${job.status.toLowerCase()}`}>{job.status.toLowerCase()}</span>
                    <span>·</span>
                    <span>{job.workMode.toLowerCase()}</span>
                    {job.location && (
                      <>
                        <span>·</span>
                        <span><MapPin size={11} /> {job.location}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>posted {formatDate(job.createdAt)}</span>
                  </div>
                </div>
                <span className="board-count">
                  <Briefcase size={13} /> {job._count?.applications ?? 0} applicants
                </span>
              </div>

              <div className="job-tags">
                {job.skills.map((skill) => (
                  <span className="tag" key={skill}>{skill}</span>
                ))}
                {job.experienceMin != null && (
                  <span className="tag mint">
                    {job.experienceMin}–{job.experienceMax ?? 'any'} yrs experience
                  </span>
                )}
              </div>

              {assignmentOf(job) && (
                <div className="assignment-card job-assignment">
                  <div className="field-label">Screening assignment (required to apply)</div>
                  <p className="assignment-text">{assignmentOf(job)}</p>
                </div>
              )}

              <div className="job-assignment-actions">
                <button type="button" className="btn ghost" onClick={() => startEditAssignment(job)}>
                  <Sparkles size={13} />
                  {assignmentOf(job) ? 'Edit / regenerate assignment' : 'Add assignment'}
                </button>
              </div>

              {editingJobId === job.id && (
                <div className="assignment-block">
                  <textarea
                    rows={6}
                    value={editAssignment}
                    onChange={(event) => setEditAssignment(event.target.value)}
                    placeholder="Generate one below, or write the assignment yourself…"
                  />
                  <div className="assignment-row">
                    <input
                      value={editComment}
                      maxLength={500}
                      onChange={(event) => setEditComment(event.target.value)}
                      placeholder="Optional: how should we tweak it?"
                    />
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={editBusy}
                      onClick={() => void regenerateAssignmentFor(job)}
                    >
                      {editBusy ? 'Generating…' : editAssignment ? 'Regenerate' : 'Generate'}
                    </button>
                  </div>
                  {editError && <p className="auth-error">{editError}</p>}
                  <div className="row-gap">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={editBusy}
                      onClick={() => void saveAssignment(job)}
                    >
                      Save assignment
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setEditingJobId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="company-grid">
                <div>
                  <div className="field-label">Compensation</div>
                  <div className="contact-row">{salaryLabel(job)}</div>
                </div>
                <div>
                  <div className="field-label">Public page</div>
                  <div className="contact-row">
                    <JobPublicLink slug={job.slug} />
                  </div>
                </div>
                <div className="company-grid-action">
                  {job.status === 'PUBLISHED' ? (
                    <button className="btn ghost" disabled={busyId === job.id} onClick={() => void setStatus(job, 'close')}>
                      <X size={13} /> Close job
                    </button>
                  ) : (
                    <button className="btn" disabled={busyId === job.id} onClick={() => void setStatus(job, 'publish')}>
                      <Check size={13} /> Publish
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
