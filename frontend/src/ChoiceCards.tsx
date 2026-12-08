import { useEffect, useState } from 'react';
import { ArrowRight, Briefcase, Check, FileText, LoaderCircle, MapPin, Sparkles } from 'lucide-react';
import { ApiError } from './api/client';
import { candidateApi } from './api/endpoints';
import type {
  CalibrationResponse,
  CalibrationTest,
  CalibrationTestKey,
  OnboardingMatch,
  ProfileUpdateInput,
  SuggestedProfile,
  User,
} from './api/types';
import { BrandMark } from './ui';
import { MAX_RESUME_BYTES, uploadResumePdf } from './resume';

type Props = {
  user: User;
  onComplete: () => void;
  onSkip: () => void;
};

type Phase = 'calibration' | 'pair' | 'about';

const LETTERS = ['A', 'B'] as const;

function isUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

export function ChoiceCards({ user, onComplete, onSkip }: Props) {
  const [calibration, setCalibration] = useState<CalibrationResponse | null>(null);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>('calibration');
  const [selections, setSelections] = useState<Partial<Record<CalibrationTestKey, string>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // "About you" step: resume, writing sample and anything else worth knowing.
  const [resumeLink, setResumeLink] = useState('');
  const [resumeName, setResumeName] = useState<string | null>(null);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeNote, setResumeNote] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<SuggestedProfile | null>(null);
  const [headline, setHeadline] = useState('');
  const [summary, setSummary] = useState('');
  const [skills, setSkills] = useState('');
  const [writingSample, setWritingSample] = useState('');
  const [extraContext, setExtraContext] = useState('');
  const [aboutBusy, setAboutBusy] = useState(false);
  const [aboutError, setAboutError] = useState<string | null>(null);

  // Optional A/B pair of real jobs (onboarding choice calibration).
  const [pair, setPair] = useState<OnboardingMatch[]>([]);
  const [pairSelected, setPairSelected] = useState<'A' | 'B' | null>(null);
  const [pairError, setPairError] = useState<string | null>(null);

  // Uploaded-resume management.
  const [hasUploadedResume, setHasUploadedResume] = useState(false);
  const [initialResumeUrl, setInitialResumeUrl] = useState('');
  const [resumeViewBusy, setResumeViewBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      candidateApi.calibration(),
      candidateApi.profile(),
      candidateApi.onboardingMatches().catch(() => null),
    ])
      .then(([response, profileResponse, matchesResponse]) => {
        if (cancelled) return;
        const { profile } = profileResponse;
        setCalibration(response);
        const initial: Partial<Record<CalibrationTestKey, string>> = {};
        for (const entry of response.completed) initial[entry.testKey] = entry.choice;
        setSelections(initial);
        setHeadline(profile.headline ?? '');
        setSummary(profile.summary ?? '');
        setSkills(profile.skills.join(', '));
        setResumeLink(profile.resumeUrl ?? '');
        setInitialResumeUrl(profile.resumeUrl ?? '');
        setResumeName(profile.resumeFileName ?? null);
        setHasUploadedResume(Boolean(profile.resumeObjectKey));
        setWritingSample(profile.writingSamples?.[0] ?? '');
        setExtraContext(profile.extraContext ?? '');
        if (matchesResponse?.canCalibrate && matchesResponse.jobs.length >= 2) {
          setPair(matchesResponse.jobs);
        }
        if (response.done || response.tests.length === 0) setPhase('about');
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Could not load your choices.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tests = calibration?.tests ?? [];
  const test: CalibrationTest | undefined = tests[index];
  const selected = test ? selections[test.key] : undefined;
  const firstName = user.name.trim().split(/\s+/)[0] || 'there';

  async function next() {
    if (!test || !selected) return;
    setSaving(true);
    setError(null);
    try {
      await candidateApi.answerCalibration(test.key, selected);
      if (index === tests.length - 1) setPhase(pair.length >= 2 ? 'pair' : 'about');
      else setIndex((current) => current + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save that choice.');
    } finally {
      setSaving(false);
    }
  }

  async function submitPair(choice: 'A' | 'B' | 'NEITHER') {
    setSaving(true);
    setPairError(null);
    try {
      if (pair.length >= 2) {
        await candidateApi.onboardingChoice({
          jobAId: pair[0].job.id,
          jobBId: pair[1].job.id,
          selected: choice,
        });
      }
      setPhase('about');
    } catch (err) {
      setPairError(err instanceof ApiError ? err.message : 'Could not save that choice.');
    } finally {
      setSaving(false);
    }
  }

  function goBack() {
    if (phase === 'about') {
      setPhase(pair.length >= 2 ? 'pair' : 'calibration');
      if (pair.length < 2) setIndex(Math.max(0, tests.length - 1));
    } else if (phase === 'pair') {
      setPhase('calibration');
      setIndex(Math.max(0, tests.length - 1));
    } else {
      setIndex((current) => Math.max(0, current - 1));
    }
  }

  async function onResumeFile(file: File | undefined) {
    if (!file) return;
    setResumeError(null);
    setResumeNote(null);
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
      const uploaded = await uploadResumePdf(file);
      setResumeName(uploaded.fileName ?? file.name);
      setHasUploadedResume(true);
      setResumeNote('Resume saved. Reading it to prefill your profile…');
      try {
        const extracted = await candidateApi.resumeExtract();
        if (extracted.suggestedProfile) {
          const profile = extracted.suggestedProfile;
          setSuggested(profile);
          setHeadline(profile.headline ?? '');
          setSummary(profile.summary ?? '');
          setSkills(profile.skills.join(', '));
          setResumeNote('Read from your resume — review the fields below.');
        } else {
          setResumeNote(extracted.message ?? 'Resume saved. Fill the fields below manually.');
        }
      } catch {
        setResumeNote('Resume saved. We could not read it automatically — fill the fields below.');
      }
    } catch (err) {
      setResumeError(err instanceof ApiError ? err.message : 'Could not upload that resume.');
    } finally {
      setResumeBusy(false);
    }
  }

  async function viewResume() {
    setResumeError(null);
    setResumeViewBusy(true);
    try {
      const { url } = await candidateApi.resumeUrl();
      window.open(url, '_blank', 'noopener');
    } catch (err) {
      setResumeError(err instanceof ApiError ? err.message : 'Could not open your resume.');
    } finally {
      setResumeViewBusy(false);
    }
  }

  async function removeUploadedResume() {
    setResumeError(null);
    try {
      await candidateApi.deleteResume();
      setHasUploadedResume(false);
      setResumeName(null);
      setResumeNote('Uploaded resume removed.');
    } catch (err) {
      setResumeError(err instanceof ApiError ? err.message : 'Could not remove your resume.');
    }
  }

  async function finishAbout() {
    setAboutError(null);
    const link = resumeLink.trim();
    if (link && !isUrl(link)) {
      setAboutError('Resume link must be a full URL (https://…).');
      return;
    }

    const payload: ProfileUpdateInput = {};
    if (link) payload.resumeUrl = link;
    else if (initialResumeUrl) payload.resumeUrl = null;
    const sample = writingSample.trim();
    if (sample) payload.writingSamples = [sample];
    const extra = extraContext.trim();
    if (extra) payload.extraContext = extra;
    if (headline.trim()) payload.headline = headline.trim();
    if (summary.trim()) payload.summary = summary.trim();
    const skillList = skills
      .split(',')
      .map((skill) => skill.trim())
      .filter(Boolean);
    if (skillList.length > 0) payload.skills = skillList;
    if (suggested) {
      if (suggested.location) payload.location = suggested.location;
      if (suggested.githubUrl) payload.githubUrl = suggested.githubUrl;
      if (suggested.linkedinUrl) payload.linkedinUrl = suggested.linkedinUrl;
      if (suggested.portfolioUrl) payload.portfolioUrl = suggested.portfolioUrl;
      if (suggested.phone) payload.phone = suggested.phone;
      if (suggested.yearsOfExperience != null) payload.yearsOfExperience = suggested.yearsOfExperience;
      if (suggested.graduationStatus) payload.graduationStatus = suggested.graduationStatus;
      if (suggested.graduationYear != null) payload.graduationYear = suggested.graduationYear;
      if (suggested.experiences.length > 0) payload.experiences = suggested.experiences;
      if (suggested.educations.length > 0) payload.educations = suggested.educations;
    }

    if (Object.keys(payload).length === 0) {
      onComplete();
      return;
    }

    setAboutBusy(true);
    try {
      await candidateApi.updateProfile(payload);
      onComplete();
    } catch (err) {
      setAboutError(err instanceof ApiError ? err.message : 'Could not save your details.');
    } finally {
      setAboutBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="choices-page">
        <span className="spinner" />
      </div>
    );
  }

  const hint =
    phase === 'pair'
      ? pairSelected
        ? `Option ${pairSelected} picked — continue when ready.`
        : 'Pick one of the two roles to continue.'
      : phase === 'about'
        ? 'Everything here is optional — add what you can.'
        : !selected
          ? 'Choose A or B to continue.'
          : index === tests.length - 1
            ? 'Last card — next is the final step.'
            : `Option ${LETTERS[test?.options.findIndex((o) => o.id === selected) ?? 0]} picked — head to the next card when ready.`;

  return (
    <div className="choices-page">
      <div className="choices-top">
        <div className="choices-brand">
          <span className="brand-mark rose"><BrandMark size={22} /></span>
          BestHire
        </div>
        <span className="choices-email">{user.email}</span>
      </div>

      <div className="choices-hero">
        <span className="hero-kicker">
          <Sparkles size={13} />
          {phase === 'pair'
            ? 'One more thing'
            : phase === 'about'
              ? 'About you'
              : `Card ${Math.min(index + 1, tests.length)} of ${tests.length || 0}`}
        </span>
        <h1 className="choices-title serif">
          {phase === 'pair'
            ? `Which would you pick, ${firstName}?`
            : phase === 'about'
              ? `Last step, ${firstName}`
              : `Welcome, ${firstName} — pick A or B`}
        </h1>
        <p className="choices-sub">
          {phase === 'pair'
            ? 'Two real roles matched to you. Your pick teaches the feed what you actually want.'
            : phase === 'about'
              ? 'Your resume, something you wrote, and any details that matter. All optional, all editable later.'
              : 'Just a few quick choices to tailor your picks. One card at a time — pick A or B on each to continue.'}
        </p>
        <div className="choice-steps" role="tablist" aria-label="Onboarding progress">
          {tests.map((item, step) => {
            const answered = Boolean(selections[item.key]);
            const current = phase === 'calibration' && step === index;
            return (
              <button
                key={item.key}
                className={`choice-step${answered ? ' done' : ''}${current ? ' current' : ''}`}
                aria-current={current ? 'step' : undefined}
                aria-label={`Card ${step + 1}${answered ? ' (answered)' : ''}`}
                disabled={phase === 'calibration' && step > index}
                onClick={() => {
                  setPhase('calibration');
                  setIndex(step);
                }}
              />
            );
          })}
          <button
            type="button"
            className={`choice-step${phase === 'about' ? ' current about' : ' about'}`}
            aria-current={phase === 'about' ? 'step' : undefined}
            aria-label="About you"
            onClick={() => setPhase('about')}
          />
        </div>
      </div>

      {error && <p className="auth-error choices-error">{error}</p>}

      {phase === 'calibration' && test && (
        <div className="choice-card" key={test.key}>
          <div className="choice-card-head">
            <h2 className="serif">{test.question}</h2>
            <span className={`choice-status${selected ? ' chosen' : ''}`}>
              {selected ? `${LETTERS[test.options.findIndex((o) => o.id === selected)]} chosen` : 'Not chosen'}
            </span>
          </div>
          <p className="choice-hint">{test.hint}</p>

          <div className="choice-options" role="group" aria-label="Choose A or B">
            {test.options.map((option, optionIndex) => {
              const active = selected === option.id;
              return (
                <button
                  type="button"
                  key={option.id}
                  className={`choice-option${active ? ' active' : ''}`}
                  aria-pressed={active}
                  onClick={() =>
                    setSelections((current) => ({ ...current, [test.key]: option.id }))
                  }
                >
                  <span className="choice-letter">{LETTERS[optionIndex]}</span>
                  <span className="choice-option-label">Option {LETTERS[optionIndex]}</span>
                  {active && <span className="choice-check"><Check size={13} /></span>}
                  <strong className="choice-option-title">{option.label}</strong>
                  <p className="choice-option-detail">{option.detail}</p>
                  <span className="choice-placeholder">More detail lands here</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {phase === 'pair' && pair.length >= 2 && (
        <div className="choice-card pair-card">
          <div className="choice-card-head">
            <h2 className="serif">Which role would you pick?</h2>
            <span className="choice-status">Optional</span>
          </div>
          <p className="choice-hint">
            Both are real listings matched to your profile. Pick the one you would rather have.
          </p>

          <div className="choice-options pair-options" role="group" aria-label="Pick one of the two roles">
            {pair.slice(0, 2).map((match, pairIndex) => {
              const letter = LETTERS[pairIndex];
              const active = pairSelected === letter;
              return (
                <button
                  type="button"
                  key={match.job.id}
                  className={`choice-option pair-option${active ? ' active' : ''}`}
                  aria-pressed={active}
                  onClick={() => setPairSelected(letter)}
                >
                  <span className="choice-letter">{letter}</span>
                  {active && <span className="choice-check"><Check size={13} /></span>}
                  <strong className="choice-option-title">{match.job.title}</strong>
                  <p className="choice-option-detail">
                    {match.job.company?.name ?? 'Company'} · {match.job.workMode.toLowerCase()}
                    {match.job.location ? ` · ${match.job.location}` : ''}
                  </p>
                  <span className="choice-option-detail pair-meta">
                    <Briefcase size={11} />{' '}
                    {match.job.skills.slice(0, 4).join(' · ') || 'No skills listed'}
                  </span>
                  {match.job.location && (
                    <span className="choice-option-detail pair-meta">
                      <MapPin size={11} /> {match.job.location}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn ghost pair-neither"
            disabled={saving}
            onClick={() => void submitPair('NEITHER')}
          >
            Neither appeals to me
          </button>
          {pairError && <p className="auth-error">{pairError}</p>}
        </div>
      )}

      {phase === 'about' && (
        <div className="choice-card about-card">
          <div className="choice-card-head">
            <h2 className="serif">Tell us about you</h2>
            <span className="choice-status">Optional</span>
          </div>
          <p className="choice-hint">
            The more we know, the sharper your picks and the better your drafts sound.
          </p>

          <div className="about-section">
            <h3 className="about-label"><FileText size={13} /> Resume</h3>
            <label className={`resume-drop${resumeBusy ? ' busy' : ''}`}>
              {resumeBusy ? <LoaderCircle size={16} className="spin-icon" /> : <FileText size={16} />}
              <span className="resume-drop-text">
                <strong>{resumeName ?? (resumeBusy ? 'Uploading and reading…' : 'Upload resume (PDF)')}</strong>
                <span>Max 5 MB · we prefill your profile from it</span>
              </span>
              <input
                type="file"
                accept="application/pdf"
                hidden
                disabled={resumeBusy}
                onChange={(event) => void onResumeFile(event.target.files?.[0])}
              />
            </label>
            {resumeNote && (
              <p className="resume-note"><Check size={12} /> {resumeNote}</p>
            )}
            {resumeError && <p className="auth-error">{resumeError}</p>}
            <label className="auth-field about-field">
              Or paste a link to your resume
              <input
                placeholder="https://drive.google.com/…"
                value={resumeLink}
                onChange={(event) => setResumeLink(event.target.value)}
              />
            </label>
            {hasUploadedResume && (
              <div className="row-gap resume-actions">
                <button
                  type="button"
                  className="btn ghost"
                  disabled={resumeViewBusy}
                  onClick={() => void viewResume()}
                >
                  {resumeViewBusy ? 'Opening…' : 'View uploaded resume'}
                </button>
                <button type="button" className="btn ghost" onClick={() => void removeUploadedResume()}>
                  Remove uploaded resume
                </button>
              </div>
            )}
          </div>

          {suggested && (
            <div className="extracted-review">
              <div className="extracted-head"><Sparkles size={12} /> Read from your resume</div>
              <label className="auth-field about-field">
                Headline
                <input value={headline} onChange={(event) => setHeadline(event.target.value)} />
              </label>
              <label className="auth-field about-field">
                Summary
                <textarea rows={3} value={summary} onChange={(event) => setSummary(event.target.value)} />
              </label>
              <label className="auth-field about-field">
                Skills (comma separated)
                <input value={skills} onChange={(event) => setSkills(event.target.value)} />
              </label>
              {(suggested.experiences.length > 0 || suggested.educations.length > 0) && (
                <p className="extracted-note">
                  {suggested.experiences.length > 0 &&
                    `${suggested.experiences.length} experience${
                      suggested.experiences.length === 1 ? '' : 's'
                    }`}
                  {suggested.experiences.length > 0 && suggested.educations.length > 0 && ' and '}
                  {suggested.educations.length > 0 &&
                    `${suggested.educations.length} education${
                      suggested.educations.length === 1 ? '' : 's'
                    }`}{' '}
                  will be saved with your profile.
                </p>
              )}
            </div>
          )}

          <div className="about-section">
            <label className="auth-field about-field">
              Something you wrote
              <textarea
                rows={4}
                placeholder="Paste an email, essay or post. We copy your tone in outreach drafts, not your content."
                value={writingSample}
                onChange={(event) => setWritingSample(event.target.value)}
              />
            </label>
          </div>

          <div className="about-section">
            <label className="auth-field about-field">
              Anything else we should know
              <textarea
                rows={3}
                placeholder="Notice period, constraints, what you want next…"
                value={extraContext}
                onChange={(event) => setExtraContext(event.target.value)}
              />
            </label>
          </div>

          {aboutError && <p className="auth-error">{aboutError}</p>}
        </div>
      )}

      <div className="choices-footer">
        <button
          type="button"
          className="btn ghost"
          disabled={phase === 'calibration' && index === 0}
          onClick={goBack}
        >
          Back
        </button>
        <button type="button" className="btn ghost" onClick={onSkip}>
          Skip for now
        </button>
        <span className="choices-hint" aria-live="polite">
          {hint}
        </span>
        {phase === 'pair' ? (
          <button
            type="button"
            className="btn primary"
            disabled={!pairSelected || saving}
            onClick={() => pairSelected && void submitPair(pairSelected)}
          >
            {saving ? 'Saving…' : 'Continue'}
            {!saving && <ArrowRight size={14} />}
          </button>
        ) : phase === 'about' ? (
          <button
            type="button"
            className="btn primary"
            disabled={aboutBusy}
            onClick={() => void finishAbout()}
          >
            {aboutBusy ? 'Saving…' : 'Finish'}
            {!aboutBusy && <ArrowRight size={14} />}
          </button>
        ) : (
          <button type="button" className="btn primary" disabled={!selected || saving} onClick={() => void next()}>
            {saving ? 'Saving…' : 'Next'}
            {!saving && <ArrowRight size={14} />}
          </button>
        )}
      </div>
    </div>
  );
}
