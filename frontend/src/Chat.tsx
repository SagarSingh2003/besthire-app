import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUp,
  Briefcase,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  LayoutGrid,
  Mail,
  Plus,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import { ApiError } from './api/client';
import { candidateApi } from './api/endpoints';
import type {
  CandidateProfile,
  ChatApplyPrompt,
  ChatApplied,
  ChatJobRef,
  ChatResponse,
  FeedItem,
  FitExplanation,
  LeadgenContact,
  OutreachDraft,
  ProofIdea,
  User,
} from './api/types';
import { BrandMark } from './ui';
import { InferredSkill } from './components/InferredSkill';

const FIND_JOBS_PROMPT = 'Find hidden jobs matching my profile';

type ChatJob = {
  id: string;
  title: string;
  company: string;
  location: string;
  type: string;
  salary: string;
  posted: string;
  tags: string[];
  about: string;
  responsibilities: string[];
  requirements: string[];
  inferredSkills: string[];
  assignments: string[];
  source?: 'INHOUSE' | 'SCRAPED';
  alreadyApplied?: boolean;
};

type Message = {
  id: number;
  role: 'user' | 'assistant' | 'jobs';
  text: string;
  /** A jobs message carries its own results so earlier carousels stay intact. */
  jobs?: ChatJob[];
  suggestions?: string[];
  fit?: FitExplanation;
  fitJob?: ChatJobRef;
  applied?: ChatApplied;
  apply?: ChatApplyPrompt;
};
type Decision = 'yes' | 'no';

type ProofSuggestion = {
  label: string;
  source: string;
  inferred: boolean;
  url: string;
  description: string;
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const stripMarkdown = (text: string) =>
  text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_>`]/g, '')
    .replace(/\r/g, '')
    .trim();

function bulletsOf(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^([-*•]|\d+\.)\s+/.test(line))
    .map((line) => stripMarkdown(line.replace(/^([-*•]|\d+\.)\s+/, '')))
    .filter(Boolean);
}

function firstParagraph(text: string): string {
  const blocks = text.split(/\n{2,}/).map((block) => stripMarkdown(block)).filter(Boolean);
  return blocks.find((block) => !block.startsWith('#'))?.slice(0, 700) ?? 'No description provided.';
}

function salaryLabel(min: number | null, max: number | null): string {
  const fmt = (n: number) => `$${Math.round(n / 1000)}k`;
  if (min != null && max != null) return `${fmt(min)}–${fmt(max)}`;
  if (min != null) return `${fmt(min)}+`;
  if (max != null) return `up to ${fmt(max)}`;
  return 'Not stated';
}

function postedLabel(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return '1 day ago';
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} week${days < 14 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function toChatJob(item: FeedItem): ChatJob {
  const job = item.job;
  const bullets = bulletsOf(job.description);
  return {
    id: job.id,
    title: job.title,
    company: job.company?.name ?? 'Company',
    location: job.location ?? (job.workMode === 'REMOTE' ? 'Remote' : job.workMode.toLowerCase()),
    type: job.workMode === 'REMOTE' ? 'Remote' : job.workMode[0] + job.workMode.slice(1).toLowerCase(),
    salary: item.job.salaryLpm?.label ?? salaryLabel(job.salaryMin, job.salaryMax),
    posted: postedLabel(job.createdAt),
    tags: [job.workMode, ...job.skills.slice(0, 3)],
    about: firstParagraph(job.description),
    responsibilities: bullets.slice(0, 6),
    requirements: [...job.skills, ...job.niceToHaveSkills].slice(0, 8),
    inferredSkills: job.inferredSkills ?? [],
    assignments: job.assignment ? [job.assignment] : [],
    source: job.source,
    alreadyApplied: item.alreadyApplied,
  };
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/** Jobs you already applied to go last; otherwise in-house first, then best fit. */
function rankedJobs(items: FeedItem[]): ChatJob[] {
  return [...items]
    .sort(
      (a, b) =>
        Number(a.alreadyApplied) - Number(b.alreadyApplied) ||
        Number((b.job.source ?? 'INHOUSE') === 'INHOUSE') -
          Number((a.job.source ?? 'INHOUSE') === 'INHOUSE') ||
        Number(a.exploration) - Number(b.exploration) ||
        b.fit.score - a.fit.score,
    )
    .map(toChatJob);
}

/** One carousel per jobs message: its own scroll position and dots. */
function JobsCarousel({
  jobs,
  decisions,
  selectedJobId,
  onOpen,
  onDecide,
  onShowAll,
}: {
  jobs: ChatJob[];
  decisions: Record<string, Decision>;
  selectedJobId: string | null;
  onOpen: (jobId: string) => void;
  onDecide: (jobId: string, decision: Decision) => void;
  onShowAll: () => void;
}) {
  const [index, setIndex] = useState(0);
  const trackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setIndex(0);
    trackRef.current?.scrollTo({ left: 0 });
  }, [jobs]);

  function stride(): number {
    const first = trackRef.current?.firstElementChild as HTMLElement | null;
    return (first?.offsetWidth ?? 0) + 12;
  }

  function scrollToJob(next: number) {
    const track = trackRef.current;
    if (!track) return;
    const target = Math.max(0, Math.min(jobs.length - 1, next));
    track.scrollTo({ left: target * stride(), behavior: 'smooth' });
  }

  function handleScroll() {
    const track = trackRef.current;
    if (!track) return;
    const step = stride();
    if (!step) return;
    setIndex(Math.max(0, Math.min(jobs.length - 1, Math.round(track.scrollLeft / step))));
  }

  function renderTile(job: ChatJob) {
    const decision = decisions[job.id];
    return (
      <article
        key={job.id}
        className={`chat-job-tile${selectedJobId === job.id ? ' selected' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={`${job.title} at ${job.company} — open job description`}
        onClick={() => onOpen(job.id)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onOpen(job.id);
          }
        }}
      >
        <div className="chat-job-head">
          <span className="job-logo">{initialsOf(job.company)}</span>
          <div>
            <h3 className="serif">{job.title}</h3>
            <div className="chat-job-meta">
              {job.company} · {job.location} · {job.posted}
            </div>
          </div>
        </div>
        <div className="job-tags">
          {job.tags.map((tag, tagIndex) => (
            <span className={`tag${tagIndex === 0 ? ' mint' : ''}`} key={tag}>
              {tag}
            </span>
          ))}
          {job.alreadyApplied && <span className="tag rose">Applied</span>}
          {job.source === 'SCRAPED' && <span className="tag gold">Scraped</span>}
        </div>
        <div className="chat-job-foot">
          <button
            type="button"
            className={`decision yes${decision === 'yes' ? ' chosen' : ''}`}
            aria-pressed={decision === 'yes'}
            onClick={(event) => {
              event.stopPropagation();
              onDecide(job.id, 'yes');
              onOpen(job.id);
            }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <Check size={12} /> Yes
          </button>
          <button
            type="button"
            className={`decision no${decision === 'no' ? ' chosen' : ''}`}
            aria-pressed={decision === 'no'}
            onClick={(event) => {
              event.stopPropagation();
              onDecide(job.id, 'no');
            }}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <X size={12} /> No
          </button>
          <span className="decision-hint">
            {decision ? 'Tap the card for the JD' : 'Pick one, or tap for the JD'}
          </span>
        </div>
      </article>
    );
  }

  return (
    <div className="carousel">
      <div className="carousel-track" ref={trackRef} onScroll={handleScroll}>
        {jobs.map((job) => (
          <div className="carousel-slide" key={job.id}>
            {renderTile(job)}
          </div>
        ))}
      </div>
      <div className="carousel-controls">
        <button
          type="button"
          className="icon-btn"
          aria-label="Previous job"
          disabled={index === 0}
          onClick={() => scrollToJob(index - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <div className="carousel-dots">
          {jobs.map((job, dotIndex) => (
            <button
              type="button"
              key={job.id}
              className={`carousel-dot${dotIndex === index ? ' active' : ''}`}
              aria-label={`Go to ${job.title}`}
              onClick={() => scrollToJob(dotIndex)}
            />
          ))}
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Next job"
          disabled={index >= jobs.length - 1}
          onClick={() => scrollToJob(index + 1)}
        >
          <ChevronRight size={16} />
        </button>
        <button type="button" className="show-all-btn" onClick={onShowAll}>
          <LayoutGrid size={13} /> Show all
        </button>
      </div>
    </div>
  );
}

export function Chat({
  user,
  seed,
  onSeedConsumed,
}: {
  user: User;
  /** An "Apply" message handed over by a button elsewhere in the app. */
  seed?: string | null;
  onSeedConsumed?: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [jobs, setJobs] = useState<ChatJob[]>([]);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [showAllJobs, setShowAllJobs] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [proofOpen, setProofOpen] = useState(false);
  const [proofPicked, setProofPicked] = useState<ProofSuggestion | null>(null);
  const [proofUrl, setProofUrl] = useState('');
  const [proofDescription, setProofDescription] = useState('');
  const [proofSaving, setProofSaving] = useState(false);
  const [proofMessage, setProofMessage] = useState<string | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  /** Newest saved proof, with the suggestion context it came from, quoted in the draft. */
  const [savedProof, setSavedProof] = useState<{
    url: string;
    description: string;
    label: string | null;
  } | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailCopied, setEmailCopied] = useState(false);
  const [dmCopied, setDmCopied] = useState(false);
  const [outreachTab, setOutreachTab] = useState<'email' | 'dm'>('email');
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [contact, setContact] = useState<LeadgenContact | null>(null);
  const [proofIdeas, setProofIdeas] = useState<ProofIdea[] | null>(null);
  const [proofIdeasBusy, setProofIdeasBusy] = useState(false);
  const [proofIdeasError, setProofIdeasError] = useState<string | null>(null);
  const [outreach, setOutreach] = useState<OutreachDraft | null>(null);
  const [outreachBusy, setOutreachBusy] = useState(false);
  const [pendingApply, setPendingApply] = useState<{ jobId: string; answers: Record<string, unknown> } | null>(null);

  const messageId = useRef(0);
  const activeJobRef = useRef<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const detailRef = useRef<HTMLDivElement | null>(null);
  const seedSentRef = useRef(false);

  const [greeting] = useState(() => {
    const hour = new Date().getHours();
    const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
    const firstName = user.name.trim().split(/\s+/)[0];
    return `Good ${part}${firstName ? `, ${firstName}` : ''}`;
  });

  // A card from an older carousel must still open: search the message payloads too.
  const selectedJob =
    jobs.find((job) => job.id === selectedJobId) ??
    messages.flatMap((message) => message.jobs ?? []).find((job) => job.id === selectedJobId) ??
    null;
  const panelOpen = showAllJobs || selectedJob !== null;

  useEffect(() => {
    candidateApi
      .profile()
      .then((response) => setProfile(response.profile))
      .catch(() => setProfile(null));
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, thinking]);

  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selectedJobId, showAllJobs]);

  // A button elsewhere in the app handed us a message ("Apply to X for the Y
  // role"): send it once so the agent can take over from there.
  useEffect(() => {
    if (!seed || seedSentRef.current) return;
    seedSentRef.current = true;
    void sendMessage(seed);
    onSeedConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  function append(role: Message['role'], text: string, extra: Partial<Message> = {}) {
    const id = ++messageId.current;
    setMessages((current) => [...current, { id, role, text, ...extra }]);
  }

  function postUserMessage(text: string) {
    append('user', text);
    setNotice(null);
    setThinking(true);
  }

  async function showJobs(prompt = FIND_JOBS_PROMPT) {
    if (thinking) return;
    postUserMessage(prompt);
    try {
      const [feed] = await Promise.all([candidateApi.feed({ limit: 10 }), delay(900)]);
      const mapped = rankedJobs(feed.items);
      setJobs(mapped);
      append(
        'jobs',
        `I found ${mapped.length} roles that match your profile. Scroll sideways to see them, tap a card for the full job description, use Yes / No if it's a fit, or hit Show all to compare them side by side.`,
        { jobs: mapped },
      );
    } catch (err) {
      append(
        'assistant',
        err instanceof ApiError ? err.message : 'I could not load jobs just now. Try again in a moment.',
      );
    } finally {
      setThinking(false);
    }
  }

  /** Re-ranks the carousel after the profile changed (e.g. a skill was added). */
  async function refreshJobs() {
    try {
      const feed = await candidateApi.feed({ limit: 10 });
      setJobs(rankedJobs(feed.items));
    } catch {
      // keep the current list if the refresh fails
    }
  }

  function handleAgentResponse(response: ChatResponse) {
    // The application being collected, or null once it finished/cancelled.
    setPendingApply(response.apply ? response.apply.context : null);
    const suggestions = response.suggestions ?? [];
    if (response.intent === 'SEARCH_JOBS') {
      const mapped = rankedJobs(response.jobs ?? []);
      setJobs(mapped);
      // Every search gets its own carousel message, so the results are always visible.
      append('jobs', response.reply, { jobs: mapped, suggestions });
      return;
    }
    if (response.fit) {
      append('assistant', response.reply, { fit: response.fit, fitJob: response.job, suggestions });
      return;
    }
    if (response.applied) {
      append('assistant', response.reply, { applied: response.applied, suggestions });
      return;
    }
    if (response.apply) {
      append('assistant', response.reply, { apply: response.apply, suggestions });
      return;
    }
    append('assistant', response.reply, { suggestions });
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || thinking) return;
    setDraft('');
    postUserMessage(trimmed);
    try {
      // The selected job (or the card in view) is the agent's context.
      const response = await candidateApi.chat({
        message: trimmed,
        selectedJobId: selectedJobId ?? jobs[0]?.id ?? null,
        applyContext: pendingApply,
      });
      handleAgentResponse(response);
    } catch (err) {
      append(
        'assistant',
        err instanceof ApiError
          ? err.message
          : 'I could not reach BestHire AI just now. Try again in a moment.',
      );
    } finally {
      setThinking(false);
    }
  }

  function decide(jobId: string, decision: Decision) {
    setDecisions((current) => ({ ...current, [jobId]: decision }));
    candidateApi.setInterest(jobId, decision === 'yes' ? 'YES' : 'NO').catch((err: unknown) => {
      setNotice(err instanceof ApiError ? err.message : 'Could not save that decision.');
    });
  }

  function openJob(jobId: string) {
    activeJobRef.current = jobId;
    setSelectedJobId(jobId);
    setShowAllJobs(false);
    setProofOpen(false);
    setProofPicked(null);
    setProofUrl('');
    setProofDescription('');
    setProofMessage(null);
    setProofError(null);
    setSavedProof(null);
    setProofIdeas(null);
    setProofIdeasError(null);
    setEmailOpen(false);
    setEmailCopied(false);
    setDmCopied(false);
    setOutreachTab('email');
    setContact(null);
    setOutreach(null);
    void loadContact(jobId);
  }

  async function loadContact(jobId: string) {
    try {
      const { contact: found } = await candidateApi.contact(jobId);
      if (activeJobRef.current === jobId) setContact(found);
    } catch {
      if (activeJobRef.current === jobId) setContact(null);
    }
  }

  async function loadProofIdeas(jobId: string) {
    setProofIdeasBusy(true);
    setProofIdeasError(null);
    try {
      const response = await candidateApi.proofIdeas(jobId);
      if (activeJobRef.current === jobId) setProofIdeas(response.ideas);
    } catch (err) {
      if (activeJobRef.current === jobId) {
        setProofIdeasError(err instanceof ApiError ? err.message : 'Could not load proof ideas.');
        setProofIdeas([]);
      }
    } finally {
      setProofIdeasBusy(false);
    }
  }

  function toggleProofPanel() {
    const next = !proofOpen;
    setProofOpen(next);
    if (next && selectedJob && proofIdeas === null && !proofIdeasBusy) {
      void loadProofIdeas(selectedJob.id);
    }
  }

  async function loadOutreach(jobId: string) {
    setOutreachBusy(true);
    try {
      const response = await candidateApi.outreachDraft(jobId);
      if (activeJobRef.current === jobId) {
        setOutreach(response.draft);
      }
    } catch {
      // Drafting failed: the panel already falls back to the basic template.
    } finally {
      setOutreachBusy(false);
    }
  }

  function toggleEmailPanel() {
    const next = !emailOpen;
    setEmailOpen(next);
    if (next && selectedJob && outreach === null && !outreachBusy) {
      void loadOutreach(selectedJob.id);
    }
  }

  function showAll() {
    setSelectedJobId(null);
    setShowAllJobs(true);
  }

  function closePanel() {
    setSelectedJobId(null);
    setShowAllJobs(false);
  }

  async function saveProof() {
    setProofSaving(true);
    setProofError(null);
    try {
      const { proof } = await candidateApi.addProof({
        url: proofUrl.trim(),
        description: proofDescription.trim(),
      });
      // Keep the saved proof (and what it demonstrates) so the draft can make the value clear.
      setSavedProof({
        url: proof.url,
        description: proof.description,
        label: proofPicked?.label ?? null,
      });
      setProofMessage('Proof added to your profile.');
      setProofUrl('');
      setProofDescription('');
      setProofOpen(false);
    } catch (err) {
      setProofError(err instanceof ApiError ? err.message : 'Could not save that proof.');
    } finally {
      setProofSaving(false);
    }
  }

  function applyProofSuggestion(suggestion: ProofSuggestion) {
    setProofUrl(suggestion.url);
    setProofDescription(suggestion.description);
    setProofPicked(suggestion);
  }

  function applyProofIdea(idea: ProofIdea) {
    setProofUrl('');
    setProofDescription(`${idea.title} — ${idea.deliverable}`);
    setProofPicked({
      label: idea.title,
      source: idea.source,
      inferred: idea.inferred,
      url: '',
      description: idea.deliverable,
    });
  }

  // Proof suggestions surface likely proof types for this role; the user always picks one
  // and can edit the prefilled values before saving.
  const proofFocus =
    selectedJob?.requirements.find((requirement) => requirement.trim().length > 0) ??
    selectedJob?.requirements[0] ??
    null;
  const proofSuggestions: ProofSuggestion[] = [
    {
      label: 'Open-source project',
      source: proofFocus ? `The JD asks for ${proofFocus}` : 'Inferred from the company profile',
      inferred: !proofFocus,
      url: 'https://github.com/you',
      description: proofFocus
        ? `Built and shipped open-source tooling around ${proofFocus}.`
        : 'Built and shipped open-source tooling I care about.',
    },
    {
      label: 'Portfolio website',
      source: proofFocus ? `The JD asks for ${proofFocus}` : 'Inferred from the company profile',
      inferred: !proofFocus,
      url: 'https://you.dev',
      description: proofFocus
        ? `Selected work showcasing ${proofFocus} in production.`
        : 'Selected work showcasing my best projects.',
    },
    {
      label: 'Case study write-up',
      source: proofFocus ? `The JD asks for ${proofFocus}` : 'Inferred from the company profile',
      inferred: !proofFocus,
      url: 'https://you.dev/case-studies',
      description: proofFocus
        ? `Case study on a ${proofFocus} feature I shipped end to end.`
        : 'Case study on a feature I shipped end to end.',
    },
  ];
  const profileLinks = [
    profile?.githubUrl ? { label: 'GitHub', url: profile.githubUrl } : null,
    profile?.portfolioUrl ? { label: 'Portfolio', url: profile.portfolioUrl } : null,
    profile?.linkedinUrl ? { label: 'LinkedIn', url: profile.linkedinUrl } : null,
  ].filter((link): link is { label: string; url: string } => link !== null);

  // Everything in the drafts comes from the candidate's own profile/resume or the job
  // posting - never invented experience.
  type ExperienceLike = { title?: string; company?: string; description?: string };
  const experiences: ExperienceLike[] = Array.isArray(profile?.experiences)
    ? (profile.experiences as ExperienceLike[])
    : [];
  const latestExperience = experiences[0];
  const profileSkills = profile?.skills ?? [];
  const matchedSkills = selectedJob
    ? profileSkills.filter((skill) =>
        selectedJob.requirements.some((requirement) => requirement.toLowerCase() === skill.toLowerCase()),
      )
    : [];
  const skillsToMention = (matchedSkills.length > 0 ? matchedSkills : profileSkills).slice(0, 3);
  const introLine = `I'm ${user.name}${profile?.headline ? `, ${profile.headline}` : ''}.`;

  // The title already names the company for scraped roles ("Open role at X").
  const rolePhrase = selectedJob
    ? selectedJob.title.toLowerCase().includes(selectedJob.company.toLowerCase())
      ? selectedJob.title
      : `${selectedJob.title} opening at ${selectedJob.company}`
    : '';

  // High-impact points from the resume only - reframed, never invented.
  const firstSentence = (text: string) => {
    const sentence = text.split(/(?<=[.!?])\s/)[0]?.trim() ?? '';
    if (sentence.length <= 140) return sentence;
    const cut = sentence.slice(0, 140);
    return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
  };
  const founderFirst = contact?.founders[0]?.name?.trim().split(/\s+/)[0] ?? null;
  const impactPoints = selectedJob
    ? [
        latestExperience?.title
          ? `${latestExperience.title}${latestExperience.company ? ` at ${latestExperience.company}` : ''}${
              latestExperience.description ? ` - ${firstSentence(latestExperience.description)}` : ''
            }`
          : null,
        skillsToMention.length > 0 ? `Hands-on with ${skillsToMention.join(', ')}.` : null,
        experiences[1]?.title
          ? `Also ${experiences[1].title}${experiences[1].company ? ` at ${experiences[1].company}` : ''}.`
          : null,
      ]
        .filter((point): point is string => Boolean(point))
        .slice(0, 3)
    : [];

  const templateStrength = skillsToMention.slice(0, 2).join(' + ') || profile?.headline || 'engineering';
  const templateSubject = selectedJob
    ? `${user.name.trim().split(/\s+/)[0] || 'Hi'}, ${templateStrength} for ${selectedJob.company}`.slice(0, 80)
    : '';
  const templateBody = selectedJob
    ? [
        founderFirst ? `Hi ${founderFirst},` : `Hi ${selectedJob.company} team,`,
        '',
        `${introLine} I'm reaching out about the ${rolePhrase}.`,
        ...(impactPoints.length > 0
          ? ['', 'What I\u2019d bring:', ...impactPoints.map((point) => `- ${point}`)]
          : []),
        '',
        'I can put together a small sample mapped to your JD before we talk - you\u2019d see the work, not just a claim.',
        '',
        'Worth a quick chat?',
        '',
        `Best,\n${user.name.trim().split(/\s+/)[0] || user.name}`,
      ].join('\n')
    : '';

  const fallbackDm = selectedJob
    ? `Hi ${founderFirst ?? selectedJob.company} - I'm ${user.name.trim().split(/\s+/)[0]}${
        profile?.headline ? `, ${profile.headline}` : ''
      }. Saw the ${selectedJob.title}. ${
        skillsToMention.slice(0, 2).join(' + ') || 'Relevant stack'
      } in hand; happy to send a small proof mapped to your JD. Open to a quick chat?`
    : '';
  // The backend drafts the DM too; this local one is only a fallback. LinkedIn's limit is 300.
  const linkedinDm = (outreach?.dm ?? fallbackDm).slice(0, 300);

  // The backend drafts the email from the profile + writing samples; local template is the fallback.
  const emailSubject = outreach?.subject ?? templateSubject;
  const emailBody = outreach?.body ?? templateBody;
  const recipientEmail = contact?.email?.address ?? null;
  const founderName = contact?.founders[0]?.name ?? null;

  // A saved proof rides along with the draft, named by what it demonstrates - not as a
  // vague "proof of value". Only shown when there is an email to put it in.
  const savedProofUrl = savedProof?.url ?? null;
  const proofHasContext = Boolean(savedProofUrl && emailBody.trim());
  const proofEmailNote = proofHasContext
    ? savedProof?.label ?? 'A quick example of the work'
    : null;
  const proofEmailSentence =
    proofHasContext && savedProof
      ? `\n\n${
          savedProof.label ? `One example - ${savedProof.label}: ` : 'One example of the work: '
        }${savedProof.description}\n${savedProof.url}`
      : '';
  const emailBodyWithProof = `${emailBody}${proofEmailSentence}`;

  const gmailHref = `https://mail.google.com/mail/?view=cm&fs=1${
    recipientEmail ? `&to=${encodeURIComponent(recipientEmail)}` : ''
  }&su=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBodyWithProof)}`;
  const linkedinHref =
    contact?.linkedinUrl ??
    (selectedJob
      ? `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${selectedJob.company} recruiter`)}`
      : '#');

  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(`Subject: ${emailSubject}\n\n${emailBodyWithProof}`);
      setEmailCopied(true);
      setTimeout(() => setEmailCopied(false), 1800);
    } catch {
      setNotice('Could not copy automatically — select the draft text manually.');
    }
  }

  async function copyDm() {
    try {
      await navigator.clipboard.writeText(linkedinDm);
      setDmCopied(true);
      setTimeout(() => setDmCopied(false), 1800);
    } catch {
      setNotice('Could not copy automatically — select the DM text manually.');
    }
  }

  const suggestions = [
    'Find jobs that match my profile',
    'Is this job a good fit?',
    'Apply to this job',
  ];

  function renderSuggestions(message: Message) {
    if (!message.suggestions || message.suggestions.length === 0) return null;
    return (
      <div className="chat-next-steps">
        {message.suggestions.map((suggestion) => (
          <button
            type="button"
            className="chat-next-step"
            key={suggestion}
            disabled={thinking}
            onClick={() => void sendMessage(suggestion)}
          >
            {suggestion}
          </button>
        ))}
      </div>
    );
  }

  /**
   * 2-3 impact lines pulled from the candidate's own resume/profile. Lines that
   * overlap the current JD (or the suggestion's skills) rank first; with no JD
   * the most concrete (metric-bearing, longest) lines win. Always non-empty.
   */
  function impactPointsFor(focus: string[]): string[] {
    const pool: string[] = [];
    const past = Array.isArray(profile?.experiences)
      ? (profile.experiences as { title?: string; company?: string; description?: string }[])
      : [];
    for (const experience of past) {
      const where = [experience.title, experience.company].filter(Boolean).join(' at ');
      const lines = (experience.description ?? '')
        .split(/\r?\n/)
        .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter((line) => line.length >= 30);
      if (lines.length === 0 && where) pool.push(where);
      pool.push(...lines);
    }
    if (profile?.summary) {
      pool.push(
        ...profile.summary
          .split(/(?<=[.!?])\s+/)
          .map((line) => line.trim())
          .filter((line) => line.length >= 30),
      );
    }

    const seen = new Set<string>();
    const unique = pool.filter((point) => {
      const key = point.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const keywords = [...focus, ...(selectedJob ? [selectedJob.title, ...selectedJob.requirements] : [])]
      .flatMap((value) => value.toLowerCase().split(/[^a-z0-9+#.]+/))
      .filter((word) => word.length >= 3);
    const score = (point: string) => {
      const lower = point.toLowerCase();
      const overlap = keywords.filter((word) => lower.includes(word)).length;
      return (/\d/.test(point) ? 2 : 0) + overlap;
    };

    const ranked = [...unique]
      .sort((a, b) => score(b) - score(a) || b.length - a.length)
      .slice(0, 3);
    if (ranked.length === 0 && profile?.skills?.length) {
      return [`Hands-on with ${profile.skills.slice(0, 4).join(', ')}.`];
    }
    return ranked;
  }

  /** Impact bullets + the candidate's links, shown under every proof suggestion. */
  function renderProofExtras(focus: string[]) {
    const points = impactPointsFor(focus);
    return (
      <>
        <ul className="proof-impact">
          {(points.length > 0
            ? points
            : ['Add impact bullets to your profile and they will show up here.']
          ).map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        {profileLinks.length > 0 && (
          <div className="proof-links">
            {profileLinks.map((link) => (
              <a
                key={link.url}
                className="proof-link"
                href={link.url}
                target="_blank"
                rel="noreferrer"
              >
                {link.label}
              </a>
            ))}
          </div>
        )}
      </>
    );
  }

  function renderJobsBody(message: Message) {
    return (
      <div className="assistant-row" key={message.id}>
        <span className="assistant-avatar"><BrandMark size={15} /></span>
        <div className="assistant-body jobs-body">
          <p>{message.text}</p>
          <JobsCarousel
            jobs={message.jobs ?? []}
            decisions={decisions}
            selectedJobId={selectedJobId}
            onOpen={openJob}
            onDecide={decide}
            onShowAll={showAll}
          />
          {renderSuggestions(message)}
        </div>
      </div>
    );
  }

  return (
    <div className={`chat-layout${panelOpen ? ' split' : ''}`}>
      <section className="chat-page">
        <div className="chat-topbar">
          <span className="model-pill">
            <Sparkles size={13} /> BestHire AI <ChevronDown size={13} />
          </span>
        </div>

        <div className="chat-messages">
          {messages.length === 0 && (
            <div className="chat-empty">
              <h1 className="serif">{greeting}</h1>
              <p>How can I help you today?</p>
              <div className="chat-suggestions">
                {suggestions.map((suggestion) => (
                  <button
                    type="button"
                    className="suggestion-card"
                    key={suggestion}
                    onClick={() => void sendMessage(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message) =>
            message.role === 'user' ? (
              <div className="user-row" key={message.id}>
                <div className="user-bubble">{message.text}</div>
              </div>
            ) : message.role === 'jobs' ? (
              renderJobsBody(message)
            ) : (
              <div className="assistant-row" key={message.id}>
                <span className="assistant-avatar"><BrandMark size={15} /></span>
                <div className="assistant-body">
                  <p className="assistant-text">{message.text}</p>

                  {message.fit && (
                    <div className="chat-fit-card">
                      <div className="chat-fit-head">
                        <span className={`fit-badge ${message.fit.level.toLowerCase()}`}>
                          <Sparkles size={12} /> {message.fit.level} fit · {message.fit.score}
                        </span>
                        {message.fitJob && (
                          <span className="chat-fit-job">
                            {message.fitJob.title} · {message.fitJob.company}
                          </span>
                        )}
                      </div>
                      {message.fit.reasons.length > 0 && (
                        <ul className="fit-list">
                          {message.fit.reasons.slice(0, 4).map((reason) => (
                            <li key={reason}><Check size={12} /> {reason}</li>
                          ))}
                        </ul>
                      )}
                      {message.fit.gaps.length > 0 && (
                        <ul className="fit-list gaps">
                          {message.fit.gaps.slice(0, 3).map((gap) => (
                            <li key={gap}>{gap}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {message.applied && (
                    <div className="chat-applied">
                      <Check size={13} />
                      <span>
                        {message.applied.alreadyApplied ? 'Already applied' : 'Application sent'} ·{' '}
                        {message.applied.jobTitle} at {message.applied.company} · code{' '}
                        <strong>{message.applied.code}</strong>
                      </span>
                    </div>
                  )}

                  {message.apply && (
                    <div className="chat-apply-card">
                      {message.apply.assignment && (
                        <div className="assignment-card chat-assignment">
                          <div className="field-label">Assignment (required to apply)</div>
                          <p className="assignment-text">{message.apply.assignment}</p>
                        </div>
                      )}
                      <div className="field-label">Before I can send it</div>
                      {message.apply.missing.length > 0 && (
                        <ul className="fit-list">
                          {message.apply.missing.map((field) => (
                            <li key={field.field}>{field.label}</li>
                          ))}
                        </ul>
                      )}
                      {message.apply.unsatisfiedProofRequirements.length > 0 && (
                        <p className="muted">
                          Proof needed:{' '}
                          {message.apply.unsatisfiedProofRequirements
                            .map((req) => req.skill ?? req.type ?? req.description ?? 'work sample')
                            .join(', ')}
                        </p>
                      )}
                      {message.apply.nextQuestion && (
                        <p className="muted">
                          Reply below with your {message.apply.nextQuestion.label.toLowerCase()}
                          {message.apply.nextQuestion.options?.length
                            ? ` (${message.apply.nextQuestion.options.join(' / ')})`
                            : ''}
                          .
                        </p>
                      )}
                    </div>
                  )}

                  {renderSuggestions(message)}
                </div>
              </div>
            ),
          )}

          {thinking && (
            <div className="assistant-row" role="status" aria-label="BestHire AI is thinking">
              <span className="assistant-avatar"><BrandMark size={15} /></span>
              <span className="thinking-dots"><i /><i /><i /></span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="chat-footer">
          <form
            className="chat-composer"
            onSubmit={(event) => {
              event.preventDefault();
              void sendMessage(draft);
            }}
          >
            {notice && <div className="chat-notice">{notice}</div>}
            <div className="composer-row">
              <button
                type="button"
                className="icon-btn"
                aria-label="Attach a file"
                onClick={() => setNotice('Attachments are not supported in chat yet.')}
              >
                <Plus size={17} />
              </button>
              <button
                type="button"
                className={`jobs-pill${jobs.length > 0 ? ' active' : ''}`}
                aria-pressed={jobs.length > 0}
                onClick={() => void showJobs()}
              >
                <Briefcase size={14} /> <span>Jobs</span>
              </button>
              <textarea
                rows={2}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void sendMessage(draft);
                  }
                }}
                placeholder={messages.length === 0 ? 'How can I help you today?' : 'Reply to BestHire AI…'}
                aria-label="Message BestHire AI"
              />
              <button
                type="submit"
                className="send-btn"
                aria-label="Send message"
                disabled={!draft.trim() || thinking}
              >
                <ArrowUp size={16} />
              </button>
            </div>
          </form>
        </div>
      </section>

      {panelOpen && (
        <aside className="job-detail" ref={detailRef}>
          {showAllJobs ? (
            <>
              <div className="job-detail-head">
                <div>
                  <h2 className="serif">All jobs</h2>
                  <p>{jobs.length} relevant roles — tap one for the full description</p>
                </div>
                <button type="button" className="icon-btn" aria-label="Close panel" onClick={closePanel}>
                  <X size={16} />
                </button>
              </div>
              <div className="all-jobs-list">
                {jobs.map((job) => {
                  const decision = decisions[job.id];
                  return (
                    <button
                      type="button"
                      className="all-jobs-item"
                      key={job.id}
                      onClick={() => openJob(job.id)}
                    >
                      <span className="job-logo small">{initialsOf(job.company)}</span>
                      <span className="all-jobs-main">
                        <span className="all-jobs-title serif">{job.title}</span>
                        <span className="chat-job-meta">
                          {job.company} · {job.location} · {job.posted}
                        </span>
                        <span className="job-tags">
                          {job.tags.map((tag, index) => (
                            <span className={`tag${index === 0 ? ' mint' : ''}`} key={tag}>
                              {tag}
                            </span>
                          ))}
                          {job.alreadyApplied && <span className="tag rose">Applied</span>}
          {job.source === 'SCRAPED' && <span className="tag gold">Scraped</span>}
                        </span>
                      </span>
                      {decision ? (
                        <span className={`decision-badge ${decision}`}>{decision === 'yes' ? 'Yes' : 'No'}</span>
                      ) : (
                        <ChevronRight size={15} className="all-jobs-chevron" />
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          ) : selectedJob ? (
            <>
              <div className="job-detail-toolbar">
                <button type="button" className="back-btn" onClick={showAll}>
                  ← All jobs
                </button>
                <button type="button" className="icon-btn" aria-label="Close panel" onClick={closePanel}>
                  <X size={16} />
                </button>
              </div>
              <div className="job-detail-body">
                <div className="job-detail-top">
                  <span className="job-logo">{initialsOf(selectedJob.company)}</span>
                  <button
                    type="button"
                    className="btn primary jd-apply-btn"
                    onClick={() =>
                      void sendMessage(`Apply to this role at ${selectedJob.company}`)
                    }
                  >
                    <Sparkles size={13} /> Apply
                  </button>
                </div>
                <h2 className="serif job-detail-title">{selectedJob.title}</h2>
                <div className="chat-job-meta">
                  {selectedJob.company} · {selectedJob.location}
                </div>
                <div className="job-tags">
                  {selectedJob.tags.map((tag, index) => (
                    <span className={`tag${index === 0 ? ' mint' : ''}`} key={tag}>
                      {tag}
                    </span>
                  ))}
                  {selectedJob.source === 'SCRAPED' && <span className="tag gold">Scraped</span>}
                </div>
                {selectedJob.inferredSkills.length > 0 && (
                  <div className="inferred-skills">
                    <div className="field-label">Likely skills (inferred, no JD) · tap to add</div>
                    <div className="job-tags">
                      {selectedJob.inferredSkills.map((skill) => (
                        <InferredSkill skill={skill} key={skill} onAdded={() => void refreshJobs()} />
                      ))}
                    </div>
                  </div>
                )}
                <div className="jd-facts">
                  <div><span>Type</span><strong>{selectedJob.type}</strong></div>
                  <div><span>Salary</span><strong>{selectedJob.salary}</strong></div>
                  <div><span>Location</span><strong>{selectedJob.location}</strong></div>
                  <div><span>Posted</span><strong>{selectedJob.posted}</strong></div>
                </div>

                <div className="jd-perks">
                  {contact?.email?.status === 'valid' && (
                    <>
                  <button
                    type="button"
                    className={`proof-cta${proofOpen ? ' open' : ''}`}
                    aria-expanded={proofOpen}
                    onClick={toggleProofPanel}
                  >
                    <span className="proof-cta-top">
                      <span className="proof-cta-eyebrow"><Sparkles size={11} /> Proof of work</span>
                      <span className="proof-cta-stars">✦ ✦ ✦</span>
                    </span>
                    <span className="proof-cta-main">
                      <span className="proof-cta-copy">
                        <strong>Attach proof</strong>
                        <span>It backs up your applications and outreach.</span>
                      </span>
                      <ArrowRight size={16} />
                    </span>
                  </button>

                  {proofOpen && !proofPicked && (
                    <div className="proof-suggestions">
                      {proofIdeasBusy && <p className="muted">Finding proof ideas for this role…</p>}
                      {proofIdeas && proofIdeas.length > 0
                        ? proofIdeas.map((idea) => (
                            <div key={idea.title} className="proof-suggestion">
                              <button
                                type="button"
                                className="proof-suggestion-pick"
                                onClick={() => applyProofIdea(idea)}
                              >
                                <span className="proof-suggestion-text">
                                  <strong>{idea.title}</strong>
                                  <span className="proof-source">
                                    {idea.source}
                                    {idea.inferred && <em className="proof-inferred"> (inferred)</em>}
                                  </span>
                                </span>
                                <ArrowRight size={14} />
                              </button>
                              {renderProofExtras(idea.skills)}
                            </div>
                          ))
                        : !proofIdeasBusy &&
                          proofSuggestions.map((suggestion) => (
                            <div key={suggestion.label} className="proof-suggestion">
                              <button
                                type="button"
                                className="proof-suggestion-pick"
                                onClick={() => applyProofSuggestion(suggestion)}
                              >
                                <span className="proof-suggestion-text">
                                  <strong>{suggestion.label}</strong>
                                  <span className="proof-source">
                                    {suggestion.source}
                                    {suggestion.inferred && (
                                      <em className="proof-inferred"> (inferred)</em>
                                    )}
                                  </span>
                                </span>
                                <ArrowRight size={14} />
                              </button>
                              {renderProofExtras(proofFocus ? [proofFocus] : [])}
                            </div>
                          ))}
                      {proofIdeasError && (
                        <p className="auth-error">{proofIdeasError} Showing generic ideas instead.</p>
                      )}
                    </div>
                  )}

                  {proofOpen && proofPicked && (
                    <div className="proof-form jd-proof-form">
                      <input
                        placeholder="https://github.com/you/project"
                        value={proofUrl}
                        onChange={(event) => setProofUrl(event.target.value)}
                      />
                      <input
                        placeholder="What did you build? (max 300 chars)"
                        maxLength={300}
                        value={proofDescription}
                        onChange={(event) => setProofDescription(event.target.value)}
                      />
                      {proofError && <p className="auth-error">{proofError}</p>}
                      <div className="row-gap">
                        <button
                          type="button"
                          className="btn primary"
                          disabled={proofSaving || !proofUrl.trim() || !proofDescription.trim()}
                          onClick={() => void saveProof()}
                        >
                          {proofSaving ? 'Saving…' : 'Save proof'}
                        </button>
                        <button type="button" className="btn ghost" onClick={() => setProofPicked(null)}>
                          Back to suggestions
                        </button>
                      </div>
                    </div>
                  )}

                  {proofMessage && (
                    <p className="proof-success"><Check size={13} /> {proofMessage}</p>
                  )}
                    </>
                  )}

                  <div className={`email-card${emailOpen ? ' open' : ''}`}>
                    <button
                      type="button"
                      className="email-toggle"
                      aria-expanded={emailOpen}
                      onClick={toggleEmailPanel}
                    >
                      <span className="email-icon"><Mail size={13} /></span>
                      <span className="email-toggle-text">
                        <strong>Cold Outreach</strong>
                        <span>Get the HR&rsquo;s attention</span>
                      </span>
                      <ChevronDown size={16} className="email-chevron" />
                    </button>

                    {emailOpen && (
                      <div className="gmail-view">
                        <div className="outreach-tabs" role="tablist" aria-label="Outreach options">
                          <button
                            type="button"
                            role="tab"
                            aria-selected={outreachTab === 'email'}
                            className={`outreach-tab${outreachTab === 'email' ? ' active' : ''}`}
                            onClick={() => setOutreachTab('email')}
                          >
                            <Mail size={13} /> Draft email
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={outreachTab === 'dm'}
                            className={`outreach-tab${outreachTab === 'dm' ? ' active' : ''}`}
                            onClick={() => setOutreachTab('dm')}
                          >
                            <UserRound size={13} /> Referral DM
                          </button>
                        </div>

                        {outreachTab === 'email' && (
                          <>
                        <div className="gmail-topbar">
                          <span className="gmail-logo"><Mail size={13} /></span>
                          <span className="gmail-topbar-title">New message</span>
                        </div>
                        <div className="gmail-meta">
                          <div>
                            <span>To</span>
                            <strong>
                              {recipientEmail ? (
                                <span className="tag blue email-chip">{recipientEmail}</span>
                              ) : (
                                `${selectedJob.company} hiring team`
                              )}
                              {founderName ? ` · ${founderName}` : ''}
                              {contact?.email?.status === 'catch_all' && (
                                <em className="gmail-missing"> · catch-all email</em>
                              )}
                              {!recipientEmail && (
                                <em className="gmail-missing"> · address not found</em>
                              )}
                            </strong>
                          </div>
                          <div><span>Subject</span><strong>{emailSubject}</strong></div>
                        </div>
                        {outreachBusy && <p className="muted gmail-note">Drafting in your voice…</p>}
                        <div className="gmail-body">
                          {emailBody}
                          {proofEmailNote && savedProofUrl && (
                            <a
                              className="proof-link-tile"
                              href={savedProofUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <Sparkles size={12} />
                              <span>
                                <strong>{proofEmailNote}</strong>
                                <span className="proof-link-desc">{savedProof?.description}</span>
                                <span className="proof-link-url">{savedProofUrl}</span>
                              </span>
                            </a>
                          )}
                        </div>
                        <div className="gmail-actions">
                          <button type="button" className="btn primary" onClick={() => void copyEmail()}>
                            {emailCopied ? <Check size={13} /> : <Copy size={13} />}
                            {emailCopied ? 'Copied' : 'Copy draft'}
                          </button>
                          <a className="btn ghost" href={gmailHref} target="_blank" rel="noreferrer">
                            Open in Gmail
                          </a>
                        </div>
                          </>
                          )}

                          {outreachTab === 'dm' && (
                        <div className="linkedin-block">
                          <div className="linkedin-head">
                            <span className="linkedin-logo">in</span>
                            <span className="linkedin-head-text">
                              <strong>{recipientEmail ? 'Prefer LinkedIn?' : 'No address found'}</strong>
                              <span>
                                {recipientEmail
                                  ? 'Reach them with a referral DM'
                                  : 'Try finding them on LinkedIn'}
                              </span>
                            </span>
                            <a
                              className="linkedin-search"
                              href={linkedinHref}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Search →
                            </a>
                          </div>
                          <div className="linkedin-dm">
                            <div className="linkedin-dm-label">
                              Referral DM <span className="dm-count">{linkedinDm.length}/300</span>
                            </div>
                            <div className="linkedin-dm-body">{linkedinDm}</div>
                            <div className="linkedin-dm-actions">
                              <button type="button" className="btn primary" onClick={() => void copyDm()}>
                                {dmCopied ? <Check size={13} /> : <Copy size={13} />}
                                {dmCopied ? 'Copied' : 'Copy DM'}
                              </button>
                            </div>
                          </div>
                        </div>
                          )}
                      </div>
                    )}
                  </div>
                </div>

                <section>
                  <h3>About the role</h3>
                  <p>{selectedJob.about}</p>
                </section>
                {selectedJob.responsibilities.length > 0 && (
                  <section>
                    <h3>More Information</h3>
                    <ul>
                      {selectedJob.responsibilities.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </section>
                )}
                {selectedJob.requirements.length > 0 && (
                  <section>
                    <h3>What we&rsquo;re looking for</h3>
                    <ul>
                      {selectedJob.requirements.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </section>
                )}
                {selectedJob.assignments.length > 0 && (
                  <section>
                    <h3>
                      Assignment <span className="assignment-badge">required to apply</span>
                    </h3>
                    {selectedJob.assignments.map((text, assignmentIndex) => (
                      <p className="assignment-text" key={assignmentIndex}>{text}</p>
                    ))}
                  </section>
                )}
              </div>
            </>
          ) : null}
        </aside>
      )}
    </div>
  );
}
