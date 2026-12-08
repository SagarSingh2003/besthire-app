import { useState, type FormEvent } from 'react';
import { Building2 } from 'lucide-react';
import { ApiError } from '../api/client';
import { companyApi } from '../api/endpoints';
import type { Company } from '../api/types';

type Props = {
  initial?: Company | null;
  onSaved: (company: Company) => void;
};

export function CompanyProfileForm({ initial, onSaved }: Props) {
  const [name, setName] = useState(initial?.name ?? '');
  const [website, setWebsite] = useState(initial?.website ?? '');
  const [industry, setIndustry] = useState(initial?.industry ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { company } = await companyApi.saveProfile({
        name,
        website: website.trim() ? website.trim() : null,
        industry: industry.trim() ? industry.trim() : null,
        description: description.trim() ? description.trim() : null,
      });
      onSaved(company);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the company profile.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel-form" onSubmit={onSubmit}>
      <div className="panel-form-head">
        <span className="job-logo"><Building2 size={18} /></span>
        <div>
          <h2 className="serif">Set up your company</h2>
          <p className="muted">
            The API needs a company profile before it can list applications or jobs.
          </p>
        </div>
      </div>

      <div className="form-grid">
        <label className="auth-field">
          <span>Company name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Acme" />
        </label>
        <label className="auth-field">
          <span>Website</span>
          <input
            type="url"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            placeholder="https://acme.com"
          />
        </label>
        <label className="auth-field">
          <span>Industry</span>
          <input
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
            placeholder="Developer tools"
          />
        </label>
        <label className="auth-field form-span">
          <span>Description</span>
          <textarea
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What does your company build?"
          />
        </label>
      </div>

      {error && <p className="auth-error">{error}</p>}

      <button className="btn primary" type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save company profile'}
      </button>
    </form>
  );
}
