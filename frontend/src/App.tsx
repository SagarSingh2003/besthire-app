import { useState } from 'react';
import type { JobPost, User } from './api/types';
import { useAuth } from './auth/useAuth';
import { clearChoicesPending, getPendingChoicesEmail, markChoicesPending } from './auth/choices';
import { Login } from './auth/Login';
import { Applications } from './Applications';
import { ChoiceCards } from './ChoiceCards';
import { Chat } from './Chat';
import { CompanyDashboard } from './CompanyDashboard';
import { CompanyJobs } from './CompanyJobs';
import { Dashboard } from './Dashboard';
import { Hires } from './Hires';
import { HiddenJobs } from './HiddenJobs';
import { Profile } from './Profile';
import { PublicJob } from './PublicJob';
import { SearchSettings } from './components/SearchSettings';
import { Sidebar, type View } from './Sidebar';

type AuthMode = 'login' | 'signup';

const CHAT_SEED_KEY = 'besthire.chatSeed';

function readChatSeed(): string | null {
  try {
    return sessionStorage.getItem(CHAT_SEED_KEY);
  } catch {
    return null;
  }
}

function storeChatSeed(message: string | null) {
  try {
    if (message) sessionStorage.setItem(CHAT_SEED_KEY, message);
    else sessionStorage.removeItem(CHAT_SEED_KEY);
  } catch {
    // private mode: the in-memory seed still works for this session
  }
}

export default function App() {
  const { user, ready, logout } = useAuth();
  const [view, setView] = useState<View>('chat');
  const [searchSettingsOpen, setSearchSettingsOpen] = useState(false);
  // A message handed to the chat by an "Apply" button elsewhere in the app.
  const [chatSeed, setChatSeed] = useState<string | null>(readChatSeed);
  // Public job pages live at /jobs/:slug (no router: read the path once + on nav).
  const [path, setPath] = useState(() => window.location.pathname);
  const [signupIntent, setSignupIntent] = useState(false);
  // A refresh mid-wizard returns to the wizard (only for a freshly signed-up candidate).
  const [needsChoices, setNeedsChoices] = useState(() =>
    Boolean(user && user.role === 'CANDIDATE' && getPendingChoicesEmail() === user.email.toLowerCase()),
  );

  const publicJobSlug = path.startsWith('/jobs/')
    ? decodeURIComponent(path.slice('/jobs/'.length).split(/[?#]/)[0])
    : null;

  function goHome() {
    window.history.replaceState(null, '', '/');
    setPath('/');
  }

  const applyMessage = (job: JobPost) =>
    `Apply to ${job.company?.name ?? 'this company'} for the ${job.title} role`;

  function openChatWith(message: string) {
    storeChatSeed(message);
    setChatSeed(message);
    setView('chat');
  }

  function clearChatSeed() {
    storeChatSeed(null);
    setChatSeed(null);
  }

  function handleAuthenticated(authed: User, mode: AuthMode) {
    setSignupIntent(false);
    setView(authed.role === 'COMPANY' ? 'dashboard' : 'chat');
    if (mode === 'signup' && authed.role === 'CANDIDATE') {
      markChoicesPending(authed.email);
      setNeedsChoices(true);
    } else {
      clearChoicesPending();
      setNeedsChoices(false);
    }
  }

  function finishChoices() {
    clearChoicesPending();
    setNeedsChoices(false);
    setView('chat');
  }

  function handleSignOut() {
    clearChoicesPending();
    setNeedsChoices(false);
    setView('chat');
    setSignupIntent(false);
    goHome();
    logout();
  }

  if (!ready) {
    return (
      <div className="auth-page">
        <span className="spinner" />
      </div>
    );
  }

  // Fresh candidate signup: finish the A/B wizard first, even on a public job URL.
  if (user && needsChoices && user.role === 'CANDIDATE') {
    return <ChoiceCards user={user} onComplete={finishChoices} onSkip={finishChoices} />;
  }

  // Public job page: visible with or without an account; Apply hands off to signup.
  if (publicJobSlug && !signupIntent) {
    return (
      <PublicJob
        slug={publicJobSlug}
        user={user}
        onSignup={() => setSignupIntent(true)}
        onHome={goHome}
        onApplyInChat={(job) => {
          openChatWith(applyMessage(job));
          goHome();
        }}
      />
    );
  }

  if (!user) {
    return (
      <Login
        initialMode={signupIntent ? 'signup' : 'login'}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (user.role === 'ADMIN') {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1 className="auth-title serif">Admin session</h1>
          <p className="auth-sub">
            Admin tooling is not part of this frontend yet. Use the API docs or Prisma Studio for
            hire verification and invoicing.
          </p>
          <button className="btn primary" onClick={handleSignOut}>Sign out</button>
        </div>
      </div>
    );
  }

  const isCompany = user.role === 'COMPANY';
  // Company users have no chat view; normalize a stored/default view to their inbox.
  const effectiveView: View = isCompany && view === 'chat' ? 'dashboard' : view;

  return (
    <div className="app">
      <div className="shell">
        <Sidebar
          active={effectiveView}
          onNavigate={setView}
          onSignOut={handleSignOut}
          onOpenSearchSettings={() => setSearchSettingsOpen(true)}
        />
        {isCompany ? (
          effectiveView === 'hidden' ? <CompanyJobs /> : <CompanyDashboard />
        ) : effectiveView === 'chat' ? (
          <Chat user={user} seed={chatSeed} onSeedConsumed={clearChatSeed} />
        ) : effectiveView === 'hidden' ? (
          <HiddenJobs onApplyInChat={(job) => openChatWith(applyMessage(job))} />
        ) : effectiveView === 'profile' ? (
          <Profile />
        ) : effectiveView === 'applications' ? (
          <Applications />
        ) : effectiveView === 'hires' ? (
          <Hires />
        ) : (
          <Dashboard onApplyInChat={(job) => openChatWith(applyMessage(job))} />
        )}
        {searchSettingsOpen && <SearchSettings onClose={() => setSearchSettingsOpen(false)} />}
      </div>
    </div>
  );
}
