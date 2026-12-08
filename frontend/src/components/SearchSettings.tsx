import { useEffect, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { ApiError } from '../api/client';
import { candidateApi } from '../api/endpoints';
import type { WorkMode } from '../api/types';
import { fromLpm, toLpm } from '../salary';
import { Toggle } from '../ui';
import { SkillEditor } from './SkillEditor';

const WORK_MODES: WorkMode[] = ['REMOTE', 'HYBRID', 'ONSITE'];

/** 1000 LPM = ₹12 Cr/year; anything above that is almost certainly rupees typed into the LPM field. */
const MAX_LPM = 1000;

type ProofChoice = 'PROOF_REQUIRED' | 'NO_PROOF' | null;

type Props = { onClose: () => void };

/**
 * The matching configuration behind every page's feed: skills, work modes,
 * location, pay expectation (entered in LPM) and whether the candidate is
 * willing to build proof of work. Saved to the profile / calibration, both of
 * which invalidate the feed cache.
 */
export function SearchSettings({ onClose }: Props) {
  const [modes, setModes] = useState<WorkMode[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [location, setLocation] = useState('');
  const [compMinLpm, setCompMinLpm] = useState('');
  const [compMaxLpm, setCompMaxLpm] = useState('');
  const [hideBelowComp, setHideBelowComp] = useState(false);
  const [years, setYears] = useState('');
  const [proof, setProof] = useState<ProofChoice>(null);
  const [proofSaved, setProofSaved] = useState<ProofChoice>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([candidateApi.profile(), candidateApi.calibrationPreferences()])
      .then(([{ profile }, { preferences }]) => {
        if (cancelled) return;
        setModes(profile.preferredWorkModes ?? []);
        setSkills(profile.skills ?? []);
        setLocation(profile.location ?? '');
        const min = toLpm(profile.compMin);
        const max = toLpm(profile.compMax);
        setCompMinLpm(min != null ? String(min) : '');
        setCompMaxLpm(max != null ? String(max) : '');
        setHideBelowComp(profile.hideBelowComp ?? false);
        setYears(profile.yearsOfExperience != null ? String(profile.yearsOfExperience) : '');
        const choice: ProofChoice =
          preferences.willingToBuildProof === true
            ? 'PROOF_REQUIRED'
            : preferences.willingToBuildProof === false
              ? 'NO_PROOF'
              : null;
        setProof(choice);
        setProofSaved(choice);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : 'Could not load your settings.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function toggleMode(mode: WorkMode) {
    setModes((current) =>
      current.includes(mode) ? current.filter((m) => m !== mode) : [...current, mode],
    );
  }

  const parseLpm = (value: string): number | null => {
    if (!value.trim()) return null;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const minAnnual = fromLpm(parseLpm(compMinLpm));
  const maxAnnual = fromLpm(parseLpm(compMaxLpm));
  const lakhs = (n: number) => Math.round(n / 100000);
  const annualHint =
    minAnnual != null && maxAnnual != null
      ? `₹${lakhs(minAnnual)}–${lakhs(maxAnnual)} L per year`
      : minAnnual != null
        ? `from ₹${lakhs(minAnnual)} L per year`
        : maxAnnual != null
          ? `up to ₹${lakhs(maxAnnual)} L per year`
          : null;

  async function save() {
    const minLpm = compMinLpm.trim() ? Number(compMinLpm) : null;
    const maxLpm = compMaxLpm.trim() ? Number(compMaxLpm) : null;
    if (
      (minLpm != null && (!Number.isFinite(minLpm) || minLpm < 0 || minLpm > MAX_LPM)) ||
      (maxLpm != null && (!Number.isFinite(maxLpm) || maxLpm < 0 || maxLpm > MAX_LPM))
    ) {
      setError(
        `Enter monthly lakhs (LPM), max ${MAX_LPM}. For example 3 LPM = ₹30 L/month = ₹36 L/year.`,
      );
      return;
    }
    if (minLpm != null && maxLpm != null && maxLpm < minLpm) {
      setError('The maximum should be at least the minimum.');
      return;
    }
    const yearsValue = years.trim() ? Number(years) : null;
    if (yearsValue != null && (!Number.isFinite(yearsValue) || yearsValue < 0 || yearsValue > 80)) {
      setError('Years of experience must be between 0 and 80. Decimals are fine (e.g. 2.5).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await candidateApi.updateProfile({
        skills,
        preferredWorkModes: modes,
        location: location.trim() || null,
        compMin: fromLpm(compMinLpm ? Number(compMinLpm) : null),
        compMax: fromLpm(compMaxLpm ? Number(compMaxLpm) : null),
        hideBelowComp,
        yearsOfExperience: yearsValue,
      });
      if (proof && proof !== proofSaved) {
        await candidateApi.answerCalibration('PROOF_PREFERENCE', proof);
      }
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Search settings"
        onClick={(event) => event.stopPropagation()}
      >
        <button className="modal-close" aria-label="Close" onClick={onClose}>
          <X size={16} />
        </button>

        <div className="settings-head">
          <span className="settings-icon"><SlidersHorizontal size={16} /></span>
          <div>
            <h2 className="serif">Search settings</h2>
            <p>This is the config behind your picks on every page. Tweak it, save, and the feed recalculates.</p>
          </div>
        </div>

        {loading ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
            <div className="settings-block">
              <div className="field-label">Skills</div>
              <SkillEditor skills={skills} onChange={setSkills} placeholder="Add a skill" />
            </div>

            <div className="settings-block">
              <div className="field-label">Work modes</div>
              <div className="settings-modes">
                {WORK_MODES.map((mode) => (
                  <button
                    type="button"
                    key={mode}
                    className={`filter-chip${modes.includes(mode) ? ' active' : ''}`}
                    aria-pressed={modes.includes(mode)}
                    onClick={() => toggleMode(mode)}
                  >
                    {mode[0] + mode.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
              <p className="field-hint">Leave all off to see every work mode.</p>
            </div>

            <div className="settings-block">
              <div className="field-label">Proof of work</div>
              <Toggle
                on={proof === 'PROOF_REQUIRED'}
                onChange={(next) => setProof(next ? 'PROOF_REQUIRED' : 'NO_PROOF')}
                label="Willing to build proof of work"
              />
              <p className="field-hint">
                Companies that ask for a small proof of work rank higher when you&rsquo;ll build one.
              </p>
            </div>

            <div className="settings-block">
              <div className="field-label">Location</div>
              <input
                className="settings-input"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="City or region (optional)"
              />
            </div>

            <div className="settings-block">
              <div className="field-label">Years of experience</div>
              <input
                className="settings-input"
                type="number"
                min={0}
                max={80}
                step={0.5}
                value={years}
                onChange={(event) => setYears(event.target.value)}
                placeholder="e.g. 2.5"
              />
              <p className="field-hint">
                Decimals are fine (2.5 = two and a half years). Jobs whose preferred experience
                range excludes you are hidden; jobs without a stated range stay.
              </p>
            </div>

            <div className="settings-block">
              <div className="field-label">Expected pay (LPM · lakhs per month)</div>
              <div className="settings-row">
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={MAX_LPM}
                  step={0.5}
                  value={compMinLpm}
                  onChange={(event) => setCompMinLpm(event.target.value)}
                  placeholder="Min (e.g. 1.5)"
                />
                <span className="muted">to</span>
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={MAX_LPM}
                  step={0.5}
                  value={compMaxLpm}
                  onChange={(event) => setCompMaxLpm(event.target.value)}
                  placeholder="Max (e.g. 3)"
                />
              </div>
              {annualHint && <p className="field-hint">≈ {annualHint}</p>}
              <p className="field-hint">
                Postings are shown in ₹ lakhs per month. 1 LPM = ₹1,00,000/month = ₹12,00,000/year.
              </p>
            </div>

            <div className="settings-block">
              <div className="field-label">Pay floor</div>
              <Toggle
                on={hideBelowComp}
                onChange={setHideBelowComp}
                label="Hide jobs below my minimum"
              />
              <p className="field-hint">
                Off: pay only affects ranking. On: jobs whose posted maximum is below your minimum
                are hidden (jobs without a salary stay).
              </p>
            </div>

            {error && <p className="auth-error">{error}</p>}

            <div className="settings-foot">
              <button type="button" className="btn primary" disabled={saving} onClick={() => void save()}>
                {saving ? 'Saving…' : 'Save settings'}
              </button>
              <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
