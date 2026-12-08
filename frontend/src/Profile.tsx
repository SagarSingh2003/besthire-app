import { useEffect, useState } from 'react';
import { Check, FileText, LoaderCircle, Sparkles, X } from 'lucide-react';
import { ApiError } from './api/client';
import { candidateApi } from './api/endpoints';
import type {
  CandidateProfile,
  Completeness,
  ProfileUpdateInput,
  SuggestedEducation,
  SuggestedExperience,
  SuggestedProfile,
} from './api/types';
import { ErrorNotice, Loading } from './components/Feedback';
import { SkillEditor } from './components/SkillEditor';
import { MAX_RESUME_BYTES, uploadResumePdf } from './resume';
import { Ring } from './ui';

type ProfileWithUser = CandidateProfile & { name?: string; email?: string };

export function Profile() {
  const [profile, setProfile] = useState<ProfileWithUser | null>(null);
  const [completeness, setCompleteness] = useState<Completeness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [headline, setHeadline] = useState('');
  const [summary, setSummary] = useState('');
  const [location, setLocation] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [writingSample, setWritingSample] = useState('');
  const [extraContext, setExtraContext] = useState('');
  const [skills, setSkills] = useState<string[]>([]);
  const [resumeLink, setResumeLink] = useState('');
  const [phone, setPhone] = useState('');
  const [yearsOfExperience, setYearsOfExperience] = useState('');
  const [graduationStatus, setGraduationStatus] = useState('');
  const [graduationYear, setGraduationYear] = useState('');
  const [experiences, setExperiences] = useState<SuggestedExperience[]>([]);
  const [educations, setEducations] = useState<SuggestedEducation[]>([]);

  const [saving, setSaving] = useState(false);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [resumeNote, setResumeNote] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [extractFailed, setExtractFailed] = useState(false);
  const [resumeText, setResumeText] = useState('');

  function fillFrom(profile: ProfileWithUser) {
    setProfile(profile);
    setHeadline(profile.headline ?? '');
    setSummary(profile.summary ?? '');
    setLocation(profile.location ?? '');
    setGithubUrl(profile.githubUrl ?? '');
    setLinkedinUrl(profile.linkedinUrl ?? '');
    setPortfolioUrl(profile.portfolioUrl ?? '');
    setWritingSample(profile.writingSamples?.[0] ?? '');
    setExtraContext(profile.extraContext ?? '');
    setSkills(profile.skills ?? []);
    setResumeLink(profile.resumeUrl ?? '');
    setPhone(profile.phone ?? '');
    setYearsOfExperience(profile.yearsOfExperience != null ? String(profile.yearsOfExperience) : '');
    setGraduationStatus(profile.graduationStatus ?? '');
    setGraduationYear(profile.graduationYear != null ? String(profile.graduationYear) : '');
    setExperiences(Array.isArray(profile.experiences) ? (profile.experiences as SuggestedExperience[]) : []);
    setEducations(Array.isArray(profile.educations) ? (profile.educations as SuggestedEducation[]) : []);
    setExtractFailed(false);
  }

  async function load() {
    setError(null);
    try {
      const response = await candidateApi.profile();
      fillFrom(response.profile);
      setCompleteness(response.completeness);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your profile.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  /**
   * Fills every field the resume supports, keeping anything already typed, and
   * returns the matching partial update so it can be persisted immediately.
   */
  function applySuggested(suggested: SuggestedProfile): ProfileUpdateInput {
    const mergedSkills = [
      ...skills,
      ...suggested.skills.filter(
        (skill) => !skills.some((s) => s.toLowerCase() === skill.toLowerCase()),
      ),
    ];
    const merged = {
      headline: headline || suggested.headline || '',
      summary: summary || suggested.summary || '',
      location: location || suggested.location || '',
      githubUrl: githubUrl || suggested.githubUrl || '',
      linkedinUrl: linkedinUrl || suggested.linkedinUrl || '',
      portfolioUrl: portfolioUrl || suggested.portfolioUrl || '',
      phone: phone || suggested.phone || '',
      yearsOfExperience:
        yearsOfExperience ||
        (suggested.yearsOfExperience != null ? String(suggested.yearsOfExperience) : ''),
      graduationStatus: graduationStatus || suggested.graduationStatus || '',
      graduationYear:
        graduationYear ||
        (suggested.graduationYear != null ? String(suggested.graduationYear) : ''),
      skills: mergedSkills,
    };

    setHeadline(merged.headline);
    setSummary(merged.summary);
    setLocation(merged.location);
    setGithubUrl(merged.githubUrl);
    setLinkedinUrl(merged.linkedinUrl);
    setPortfolioUrl(merged.portfolioUrl);
    setPhone(merged.phone);
    setYearsOfExperience(merged.yearsOfExperience);
    setGraduationStatus(merged.graduationStatus);
    setGraduationYear(merged.graduationYear);
    setSkills(merged.skills);
    if (experiences.length === 0 && suggested.experiences.length > 0) {
      setExperiences(suggested.experiences);
    }
    if (educations.length === 0 && suggested.educations.length > 0) {
      setEducations(suggested.educations);
    }

    const patch: ProfileUpdateInput = {};
    if (merged.headline !== headline) patch.headline = merged.headline;
    if (merged.summary !== summary) patch.summary = merged.summary;
    if (merged.location !== location) patch.location = merged.location;
    if (merged.githubUrl !== githubUrl) patch.githubUrl = merged.githubUrl;
    if (merged.linkedinUrl !== linkedinUrl) patch.linkedinUrl = merged.linkedinUrl;
    if (merged.portfolioUrl !== portfolioUrl) patch.portfolioUrl = merged.portfolioUrl;
    if (merged.phone !== phone) patch.phone = merged.phone;
    if (merged.yearsOfExperience !== yearsOfExperience) {
      const years = Number(merged.yearsOfExperience);
      patch.yearsOfExperience =
        merged.yearsOfExperience && Number.isFinite(years) ? years : null;
    }
    if (merged.graduationStatus !== graduationStatus) patch.graduationStatus = merged.graduationStatus;
    if (merged.graduationYear !== graduationYear) {
      const year = Number(merged.graduationYear);
      patch.graduationYear = merged.graduationYear && Number.isFinite(year) ? year : null;
    }
    if (merged.skills.length !== skills.length) patch.skills = merged.skills;
    if (experiences.length === 0 && suggested.experiences.length > 0) {
      patch.experiences = suggested.experiences as unknown[];
    }
    if (educations.length === 0 && suggested.educations.length > 0) {
      patch.educations = suggested.educations as unknown[];
    }
    return patch;
  }

  /** Persists just the extracted fields; unrelated unsaved edits stay local. */
  async function saveSuggested(patch: ProfileUpdateInput): Promise<boolean> {
    if (Object.keys(patch).length === 0) return true;
    try {
      const response = await candidateApi.updateProfile(patch);
      setProfile(response.profile);
      setCompleteness(response.completeness);
      return true;
    } catch {
      return false;
    }
  }

  async function extractResume() {
    setResumeError(null);
    setExtractFailed(false);
    setResumeBusy(true);
    setResumeNote('Reading it…');
    try {
      const extracted = await candidateApi.resumeExtract();
      if (extracted.suggestedProfile) {
        const patch = applySuggested(extracted.suggestedProfile);
        const saved = await saveSuggested(patch);
        setResumeNote(
          extracted.warning ??
            (saved
              ? 'Read from your resume and added to your profile.'
              : 'Read from your resume - review the fields and save.'),
        );
      } else {
        setResumeNote(extracted.message ?? 'Could not read it automatically - edit the fields below.');
        setExtractFailed(true);
      }
    } catch (err) {
      setResumeNote(
        err instanceof ApiError
          ? `${err.message} - edit the fields below, or try again.`
          : 'Could not read it automatically - edit the fields below.',
      );
      setExtractFailed(true);
    } finally {
      setResumeBusy(false);
    }
  }

  async function extractPastedText() {
    setResumeError(null);
    setResumeBusy(true);
    try {
      const extracted = await candidateApi.resumeExtractText(resumeText.trim());
      if (extracted.suggestedProfile) {
        const patch = applySuggested(extracted.suggestedProfile);
        const saved = await saveSuggested(patch);
        setExtractFailed(false);
        setResumeNote(
          extracted.warning ??
            (saved
              ? 'Read from the pasted text and added to your profile.'
              : 'Read from the pasted text - review the fields and save.'),
        );
      } else {
        setResumeNote(extracted.message ?? 'Could not read that text - edit the fields below.');
      }
    } catch (err) {
      setResumeError(err instanceof ApiError ? err.message : 'Could not read that text.');
    } finally {
      setResumeBusy(false);
    }
  }

  async function onResumeFile(file: File | undefined) {
    if (!file) return;
    setResumeError(null);
    setResumeNote(null);
    setExtractFailed(false);
    if (file.type !== 'application/pdf') {
      setResumeError('Only PDF resumes are supported.');
      return;
    }
    if (file.size > MAX_RESUME_BYTES) {
      setResumeError('Resume must be 5 MB or smaller.');
      return;
    }
    setResumeBusy(true);
    try {
      const resume = await uploadResumePdf(file);
      setResumeNote(`Uploaded ${resume.fileName ?? file.name}. Reading it…`);
      setProfile((current) =>
        current
          ? { ...current, resumeFileName: resume.fileName, resumeStatus: 'UPLOADED' }
          : current,
      );
      await extractResume();
    } catch (err) {
      setResumeError(err instanceof ApiError ? err.message : 'Could not upload that resume.');
    } finally {
      setResumeBusy(false);
    }
  }

  async function save() {
    const link = resumeLink.trim();
    if (link) {
      try {
        new URL(link);
      } catch {
        setError('Resume link must be a full URL (https://…).');
        return;
      }
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const years = Number(yearsOfExperience);
      const gradYear = Number(graduationYear);
      const payload: ProfileUpdateInput = {
        headline: headline.trim() || null,
        summary: summary.trim() || null,
        location: location.trim() || null,
        githubUrl: githubUrl.trim() || null,
        linkedinUrl: linkedinUrl.trim() || null,
        portfolioUrl: portfolioUrl.trim() || null,
        resumeUrl: link || null,
        writingSamples: writingSample.trim() ? [writingSample.trim()] : [],
        extraContext: extraContext.trim() || null,
        skills,
        phone: phone.trim() || null,
        yearsOfExperience: yearsOfExperience.trim() && Number.isFinite(years) ? years : null,
        graduationStatus: graduationStatus.trim() || null,
        graduationYear: graduationYear.trim() && Number.isFinite(gradYear) ? gradYear : null,
        experiences: experiences as unknown[],
        educations: educations as unknown[],
      };
      const response = await candidateApi.updateProfile(payload);
      fillFrom(response.profile);
      setCompleteness(response.completeness);
      setNotice('Profile saved - your picks were refreshed.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="main"><Loading label="Loading your profile…" /></div>;
  if (!profile) return <div className="main"><ErrorNotice message={error ?? 'Profile unavailable'} onRetry={() => void load()} /></div>;

  return (
    <div className="main">
      <header className="hero profile-hero">
        <div className="hero-inner">
          <span className="hero-kicker"><Sparkles size={13} /> Your profile</span>
          <h1 className="hero-title">{profile.name ?? 'You'}</h1>
          <p className="hero-sub">
            {profile.email} · everything here feeds your picks, drafts and fit scores.
          </p>
        </div>
      </header>

      <div className="content profile-content">
        {error && <ErrorNotice message={error} onRetry={() => void load()} />}
        {notice && <div className="inline-notice">{notice}</div>}

        <section className="profile-card">
          <div className="profile-card-head">
            <h2 className="serif">Resume</h2>
            {completeness && (
              <Ring value={completeness.percent} size={40} stroke={4} label={`${completeness.percent}%`} labelSize={9} />
            )}
          </div>
          <p className="profile-hint">
            {profile.resumeFileName
              ? `On file: ${profile.resumeFileName}`
              : profile.resumeUrl
                ? `Linked: ${profile.resumeUrl}`
                : 'No resume on file yet - upload a PDF or paste a link.'}
          </p>
          <label className={`resume-drop${resumeBusy ? ' busy' : ''}`}>
            {resumeBusy ? <LoaderCircle size={16} className="spin-icon" /> : <FileText size={16} />}
            <span className="resume-drop-text">
              <strong>{resumeBusy ? 'Uploading and reading…' : 'Re-upload resume (PDF)'}</strong>
              <span>Max 5 MB · its details are added to your profile</span>
            </span>
            <input
              type="file"
              accept="application/pdf"
              hidden
              disabled={resumeBusy}
              onChange={(event) => void onResumeFile(event.target.files?.[0])}
            />
          </label>
          {resumeNote && <p className="resume-note"><Check size={12} /> {resumeNote}</p>}
          {extractFailed && (
            <>
              <button
                type="button"
                className="btn ghost"
                disabled={resumeBusy}
                onClick={() => void extractResume()}
              >
                Try reading it again
              </button>
              <div className="resume-paste">
                <label className="auth-field about-field">
                  Or paste your resume text and we&rsquo;ll read that
                  <textarea
                    rows={5}
                    value={resumeText}
                    onChange={(event) => setResumeText(event.target.value)}
                    placeholder="Paste the text from your resume PDF…"
                  />
                </label>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={resumeBusy || resumeText.trim().length < 80}
                  onClick={() => void extractPastedText()}
                >
                  Read pasted text
                </button>
              </div>
            </>
          )}
          {resumeError && <p className="auth-error">{resumeError}</p>}
          <label className="auth-field about-field">
            Or a link to your resume
            <input value={resumeLink} onChange={(event) => setResumeLink(event.target.value)} placeholder="https://…" />
          </label>
        </section>

        <section className="profile-card">
          <div className="profile-card-head">
            <h2 className="serif">Skills</h2>
            <span className="choice-status">{skills.length} saved</span>
          </div>
          <SkillEditor skills={skills} onChange={setSkills} placeholder="Add a skill (e.g. TypeScript)" />
        </section>

        <section className="profile-card">
          <h2 className="serif">Basics</h2>
          <label className="auth-field about-field">
            Headline
            <input value={headline} onChange={(event) => setHeadline(event.target.value)} placeholder="Founding Engineer" />
          </label>
          <label className="auth-field about-field">
            Summary
            <textarea rows={4} value={summary} onChange={(event) => setSummary(event.target.value)} />
          </label>
          <div className="profile-grid">
            <label className="auth-field about-field">
              Location
              <input value={location} onChange={(event) => setLocation(event.target.value)} />
            </label>
            <label className="auth-field about-field">
              GitHub
              <input value={githubUrl} onChange={(event) => setGithubUrl(event.target.value)} placeholder="https://github.com/…" />
            </label>
            <label className="auth-field about-field">
              LinkedIn
              <input value={linkedinUrl} onChange={(event) => setLinkedinUrl(event.target.value)} placeholder="https://linkedin.com/in/…" />
            </label>
            <label className="auth-field about-field">
              Portfolio
              <input value={portfolioUrl} onChange={(event) => setPortfolioUrl(event.target.value)} placeholder="https://…" />
            </label>
            <label className="auth-field about-field">
              Phone
              <input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+91…" />
            </label>
            <label className="auth-field about-field">
              Years of experience
              <input
                type="number"
                min={0}
                value={yearsOfExperience}
                onChange={(event) => setYearsOfExperience(event.target.value)}
              />
            </label>
            <label className="auth-field about-field">
              Graduation status
              <input
                value={graduationStatus}
                onChange={(event) => setGraduationStatus(event.target.value)}
                placeholder="Graduated / Final year…"
              />
            </label>
            <label className="auth-field about-field">
              Graduation year
              <input
                type="number"
                value={graduationYear}
                onChange={(event) => setGraduationYear(event.target.value)}
              />
            </label>
          </div>
        </section>

        {(experiences.length > 0 || educations.length > 0) && (
          <section className="profile-card">
            <h2 className="serif">Experience &amp; education</h2>
            <p className="profile-hint">
              Read from your resume and saved with your profile. Remove anything that isn&rsquo;t yours.
            </p>
            <ul className="resume-found-list">
              {experiences.map((entry, index) => (
                <li key={`exp-${index}`}>
                  <span>
                    <strong>{entry.title ?? 'Experience'}</strong>
                    {entry.company ? ` · ${entry.company}` : ''}
                    {(entry.startDate || entry.endDate) && (
                      <em>{[entry.startDate, entry.endDate].filter(Boolean).join(' – ')}</em>
                    )}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Remove experience"
                    onClick={() => setExperiences((current) => current.filter((_, i) => i !== index))}
                  >
                    <X size={13} />
                  </button>
                </li>
              ))}
              {educations.map((entry, index) => (
                <li key={`edu-${index}`}>
                  <span>
                    <strong>{entry.degree ?? entry.institution ?? 'Education'}</strong>
                    {entry.degree && entry.institution ? ` · ${entry.institution}` : ''}
                    {entry.graduationYear ? <em>{entry.graduationYear}</em> : null}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Remove education"
                    onClick={() => setEducations((current) => current.filter((_, i) => i !== index))}
                  >
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="profile-card">
          <h2 className="serif">Voice &amp; context</h2>
          <label className="auth-field about-field">
            A piece of your writing
            <textarea
              rows={4}
              value={writingSample}
              onChange={(event) => setWritingSample(event.target.value)}
              placeholder="Drafts copy your tone from this."
            />
          </label>
          <label className="auth-field about-field">
            Anything else we should know
            <textarea rows={3} value={extraContext} onChange={(event) => setExtraContext(event.target.value)} />
          </label>
        </section>

        <div className="profile-save">
          <button type="button" className="btn primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save profile'}
          </button>
          <span className="muted">Saving recalculates your job fits.</span>
        </div>
      </div>
    </div>
  );
}
