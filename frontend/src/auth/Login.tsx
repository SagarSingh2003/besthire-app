import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { ApiError } from '../api/client';
import type { User } from '../api/types';
import { BrandMark } from '../ui';
import { useAuth } from './useAuth';

type Mode = 'login' | 'signup';
type PublicRole = 'CANDIDATE' | 'COMPANY';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Props = {
  onAuthenticated: (user: User, mode: Mode) => void;
  /** Open directly on the signup tab (e.g. "Apply" on a public job). */
  initialMode?: Mode;
};

export function Login({ onAuthenticated, initialMode = 'login' }: Props) {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [role, setRole] = useState<PublicRole>('CANDIDATE');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function switchMode(next: Mode) {
    setMode(next);
    setFieldErrors({});
    setBanner(null);
    setNotice(null);
    setPassword('');
    setConfirm('');
  }

  function validate(): boolean {
    const errors: Record<string, string> = {};
    if (mode === 'signup' && !name.trim()) errors.name = 'Enter your name.';
    if (!email.trim()) errors.email = 'Enter your email address.';
    else if (!EMAIL_RE.test(email.trim())) errors.email = 'Enter a valid email address.';
    if (!password) errors.password = 'Enter your password.';
    else if (mode === 'signup' && password.length < 8) {
      errors.password = 'Password must be at least 8 characters.';
    }
    if (mode === 'signup') {
      if (!confirm) errors.confirm = 'Repeat your password.';
      else if (confirm !== password) errors.confirm = 'Passwords do not match.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBanner(null);
    setNotice(null);
    if (!validate()) return;
    setSubmitting(true);
    try {
      const user =
        mode === 'login'
          ? await login(email.trim(), password, remember)
          : await register(
              {
                name: name.trim(),
                email: email.trim(),
                password,
                role,
              },
              remember,
            );
      onAuthenticated(user, mode);
    } catch (err) {
      setBanner(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="brand-mark rose"><BrandMark size={24} /></span>
          BestHire
        </div>

        <div className="auth-head">
          <h1 className="auth-title serif">
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h1>
          <p className="auth-sub">
            {mode === 'login'
              ? "Sign in to browse jobs and hidden roles written for you."
              : "Add your name and email — we'll find roles and write to the people who can hire you."}
          </p>
        </div>

        <form className="auth-form" onSubmit={onSubmit} noValidate>
          {mode === 'signup' && (
            <>
              <label className="auth-field">
                <span>Name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? 'err-name' : undefined}
                />
                {fieldErrors.name && <em className="field-error" id="err-name">{fieldErrors.name}</em>}
              </label>

              <div className="role-choice" role="group" aria-label="Account type">
                <button
                  type="button"
                  className={`role-choice-option${role === 'CANDIDATE' ? ' active' : ''}`}
                  onClick={() => setRole('CANDIDATE')}
                >
                  Candidate
                  <span>Find work</span>
                </button>
                <button
                  type="button"
                  className={`role-choice-option${role === 'COMPANY' ? ' active' : ''}`}
                  onClick={() => setRole('COMPANY')}
                >
                  Company
                  <span>Hire people</span>
                </button>
              </div>
            </>
          )}

          <label className="auth-field">
            <span>Email</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              autoFocus
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? 'err-email' : undefined}
            />
            {fieldErrors.email && <em className="field-error" id="err-email">{fieldErrors.email}</em>}
          </label>

          <label className="auth-field">
            <span>Password</span>
            <span className="pw-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Create a password' : 'Your password'}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'err-password' : undefined}
              />
              <button
                type="button"
                className="pw-toggle"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((current) => !current)}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </span>
            {mode === 'signup' && !fieldErrors.password && (
              <em className="field-hint">At least 8 characters.</em>
            )}
            {fieldErrors.password && <em className="field-error" id="err-password">{fieldErrors.password}</em>}
          </label>

          {mode === 'signup' && (
            <label className="auth-field">
              <span>Confirm password</span>
              <span className="pw-wrap">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Repeat your password"
                  autoComplete="new-password"
                  aria-invalid={Boolean(fieldErrors.confirm)}
                  aria-describedby={fieldErrors.confirm ? 'err-confirm' : undefined}
                />
              </span>
              {fieldErrors.confirm && <em className="field-error" id="err-confirm">{fieldErrors.confirm}</em>}
            </label>
          )}

          {mode === 'login' && (
            <div className="login-row">
              <label className="remember-row">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                Remember me
              </label>
              <button
                type="button"
                className="link-btn"
                onClick={() =>
                  setNotice("Password reset isn't available yet — it will connect with real auth later.")
                }
              >
                Forgot password?
              </button>
            </div>
          )}

          {notice && <p className="login-notice">{notice}</p>}
          {banner && <p className="auth-error" role="alert">{banner}</p>}

          <button className="btn primary auth-submit" type="submit" disabled={submitting}>
            {submitting ? (
              <>
                <LoaderCircle size={15} className="spin-icon" />
                {mode === 'login' ? 'Signing in…' : 'Creating account…'}
              </>
            ) : mode === 'login' ? (
              'Sign in'
            ) : (
              'Create account'
            )}
          </button>
        </form>

        <button type="button" className="login-toggle" onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}>
          {mode === 'login' ? 'No account? Create one' : 'Already have an account? Sign in'}
        </button>
      </div>
    </div>
  );
}
