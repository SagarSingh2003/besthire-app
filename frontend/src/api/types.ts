/**
 * Types mirroring the BestHire Fastify API payloads (see ~/besthire/src/modules and
 * prisma/schema.prisma). Dates arrive over JSON as ISO strings.
 */

export type Role = 'CANDIDATE' | 'COMPANY' | 'ADMIN';
export type JobStatus = 'DRAFT' | 'PUBLISHED' | 'CLOSED';
export type WorkMode = 'REMOTE' | 'HYBRID' | 'ONSITE';
export type CompanySize = 'STARTUP' | 'MNC';
export type FitLevel = 'STRONG' | 'MEDIUM' | 'LOW';
export type ApplicationStatus =
  | 'APPLIED'
  | 'SHORTLISTED'
  | 'INTERVIEW'
  | 'OFFERED'
  | 'HIRED'
  | 'REJECTED'
  | 'WITHDRAWN';
export type HireStatus =
  | 'PENDING_CANDIDATE_CONFIRMATION'
  | 'CONFIRMED_BY_CANDIDATE'
  | 'VERIFIED'
  | 'INVOICED'
  | 'PAID'
  | 'REJECTED';
export type ProofType = 'GITHUB_REPO' | 'PORTFOLIO' | 'PROJECT' | 'CERT' | 'OTHER';

/* ------------------------------------------------------------------ auth */

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt?: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

/* -------------------------------------------------------------- companies */

export interface CompanySummary {
  id: string;
  name: string;
  website?: string | null;
  companySize?: CompanySize | null;
}

export interface Company extends CompanySummary {
  ownerId?: string;
  domain?: string | null;
  industry?: string | null;
  description?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/* ------------------------------------------------------------------- jobs */

export interface ProofRequirement {
  skill?: string | null;
  type?: string | null;
  description?: string | null;
  required?: boolean | null;
}

export interface CustomQuestion {
  key: string;
  label: string;
  type: 'TEXT' | 'NUMBER' | 'SELECT' | 'BOOLEAN';
  required: boolean;
  options?: string[];
}

export interface ApplicationRequirements {
  requiredFields?: string[];
  customQuestions?: CustomQuestion[];
}

export interface SalaryLpm {
  min: number | null;
  max: number | null;
  label: string;
  currency: string;
  period: string;
  unit?: string;
}

export interface JobPost {
  id: string;
  companyId: string;
  company?: CompanySummary;
  slug: string;
  title: string;
  description: string;
  skills: string[];
  niceToHaveSkills: string[];
  /** Guessed from the company profile when no JD exists - always shown as inferred. */
  inferredSkills?: string[];
  workMode: WorkMode;
  location: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  /** Derived by the backend: the same range in lakhs per month (INR). */
  salaryLpm?: SalaryLpm | null;
  experienceLevel: string | null;
  /** Preferred years of experience (inclusive), set by the company. */
  experienceMin?: number | null;
  experienceMax?: number | null;
  status: JobStatus;
  /** Compulsory take-home task; candidates must submit a link to apply. */
  assignment?: string | null;
  /** INHOUSE = posted through BestHire; SCRAPED = imported from leadgen. */
  source?: 'INHOUSE' | 'SCRAPED';
  proofRequirements?: ProofRequirement[] | null;
  applicationRequirements?: ApplicationRequirements | null;
  directApplyUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: { applications: number };
}

export interface JobListResponse {
  jobs: JobPost[];
  page: number;
  limit: number;
  total: number;
}

/* ------------------------------------------------------------------- fit */

export interface FitExplanation {
  score: number;
  level: FitLevel;
  matchedSkills: string[];
  missingSkills: string[];
  matchedNiceToHave: string[];
  missingNiceToHave: string[];
  reasons: string[];
  gaps: string[];
}

export interface MatchBreakdown {
  coreScore: number;
  affinityBonus: number;
  calibrationBonus: number;
  feedScore: number;
  geminiScore?: number;
  reason?: string;
}

export interface FeedItem {
  job: JobPost;
  match: MatchBreakdown;
  fit: FitExplanation;
  exploration: boolean;
  alreadyApplied: boolean;
}

export interface FeedResponse {
  items: FeedItem[];
  page: number;
  limit: number;
  total: number;
  meta: {
    geminiUsed: boolean;
    cached: boolean;
    shortlistSize: number;
    calibration: Record<string, unknown>;
  };
}

/* ------------------------------------------------------------------- chat */

export type ChatIntent = 'SEARCH_JOBS' | 'FIT_CHECK' | 'APPLY' | 'UNKNOWN';

export interface ChatJobRef {
  id: string;
  title: string;
  company: string;
}

export interface ChatApplied {
  code: string;
  jobTitle: string;
  company: string;
  alreadyApplied: boolean;
}

/** The agent can send the application only after these are handled. */
export interface ChatApplyPrompt {
  jobId: string;
  jobTitle: string;
  company: string;
  /** The job's compulsory assignment text, when it has one. */
  assignment?: string | null;
  missing: MissingField[];
  unsatisfiedProofRequirements: ProofRequirement[];
  fit: FitExplanation;
  /** The one field the agent is asking for next (answer in the composer). */
  nextQuestion: {
    field: string;
    label: string;
    questionType: MissingField['questionType'] | null;
    options: string[] | null;
  } | null;
  /** Echo this back with the next message so the agent keeps the application state. */
  context: { jobId: string; answers: Record<string, unknown> };
}

export interface ChatResponse {
  intent: ChatIntent;
  reply: string;
  /** Exactly two next-step prompts the user can send back. */
  suggestions?: string[];
  /** Search scope: ANY keeps the in-house-first mix. */
  source?: 'ANY' | 'INHOUSE' | 'SCRAPED';
  jobs?: FeedItem[];
  total?: number;
  job?: ChatJobRef;
  fit?: FitExplanation;
  applied?: ChatApplied;
  apply?: ChatApplyPrompt;
  /** The user dropped the application the agent was collecting. */
  applyCancelled?: boolean;
}

/* ---------------------------------------------------------------- profile */

export interface CandidateProfile {
  id: string;
  userId: string;
  headline: string | null;
  summary: string | null;
  /** Content the candidate wrote, used to mimic their voice in drafts. */
  writingSamples: string[];
  skills: string[];
  location: string | null;
  preferredWorkModes: WorkMode[];
  compMin: number | null;
  compMax: number | null;
  /** Opt-in: hide feed jobs whose posted salary max is below compMin. */
  hideBelowComp?: boolean;
  graduationStatus: string | null;
  graduationYear: number | null;
  yearsOfExperience: number | null;
  noticePeriod: string | null;
  githubUrl: string | null;
  linkedinUrl: string | null;
  portfolioUrl: string | null;
  resumeUrl: string | null;
  /** Set when a PDF resume was uploaded to storage. */
  resumeObjectKey?: string | null;
  resumeFileName?: string | null;
  resumeStatus?: 'NONE' | 'UPLOADED' | 'EXTRACTED';
  resumeUploadedAt?: string | null;
  phone: string | null;
  extraContext: string | null;
  experiences?: unknown;
  educations?: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface Completeness {
  percent: number;
  complete: boolean;
  missing: { field: string; label: string }[];
}

export interface ProfileResponse {
  profile: CandidateProfile & { name?: string; email?: string };
  completeness: Completeness;
}

/* ---------------------------------------------------------------- proofs */

export interface ProofOfWork {
  id: string;
  candidateId: string;
  type: ProofType;
  description: string;
  url: string;
  skills: string[];
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------- applications */

export interface MissingField {
  field: string;
  label: string;
  type: 'PROFILE_FIELD' | 'CUSTOM_QUESTION';
  questionType?: 'TEXT' | 'NUMBER' | 'SELECT' | 'BOOLEAN';
  options?: string[];
}

export interface PrefillPayload {
  prefilled: Record<string, unknown>;
  missing: MissingField[];
  missingProofRequirements: ProofRequirement[];
}

export interface CandidateJobDetail {
  job: JobPost;
  fit: FitExplanation;
  prefill: PrefillPayload;
  candidateProofs: ProofOfWork[];
  alreadyApplied: { id: string; code: string; status: ApplicationStatus } | null;
}

export interface HireSummary {
  id: string;
  status: HireStatus;
  feeAmount: number;
  annualSalary: number;
}

/** Full hire record as returned by /candidate/hires and /company/hires. */
export interface HireRecord extends HireSummary {
  feePercent?: number;
  feeAgreedAt?: string | null;
  /** Captured at hire time when the declared salary looked suspicious. */
  salaryCheck?: string | null;
  joiningDate?: string | null;
  candidateConfirmedAt?: string | null;
  verifiedAt?: string | null;
  invoiceRef?: string | null;
  paidAt?: string | null;
  verificationNote?: string | null;
  createdAt?: string;
  updatedAt?: string;
  title?: string | null;
  application?: { id: string; code: string; status: ApplicationStatus } | null;
  job?: { id: string; title: string; slug: string } | null;
  company?: { id: string; name: string } | null;
  candidate?: {
    id: string;
    user?: { id: string; name: string; email: string } | null;
  } | null;
}

/* ------------------------------------------------------------ interests */

export type InterestSource = 'FEED' | 'ONBOARDING_CHOICE';

export interface CandidateInterest {
  id: string;
  jobId: string;
  decision: 'YES' | 'NO';
  source: InterestSource;
  selectedOverJobId: string | null;
  createdAt: string;
  updatedAt: string;
  job: Pick<JobPost, 'id' | 'slug' | 'title'>;
}

/* ----------------------------------------------------------- onboarding */

export interface OnboardingMatch {
  job: JobPost;
  coreScore: number;
  affinityBonus: number;
  feedScore: number;
}

export interface OnboardingMatchesResponse {
  jobs: OnboardingMatch[];
  canCalibrate: boolean;
}

export interface Application {
  id: string;
  code: string;
  jobId: string;
  candidateId: string;
  status: ApplicationStatus;
  proofIds: string[];
  /** Link submitted for the job's compulsory assignment, when it had one. */
  assignmentUrl?: string | null;
  profileSnapshot?: {
    candidate?: { name?: string | null; email?: string | null; headline?: string | null };
    job?: { title?: string };
  };
  answers?: Record<string, unknown> | null;
  salaryExpectation?: number | null;
  coreScore: number;
  priorityScore: number;
  hasRelevantProof: boolean;
  job?: Pick<JobPost, 'id' | 'title' | 'slug' | 'status'> & { company?: CompanySummary };
  /** File name of the resume attached to this application (null when none). */
  resumeFileName?: string | null;
  hire?: HireSummary | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApplicationListResponse {
  applications: Application[];
  page: number;
  limit: number;
  total: number;
}

/** Application detail (GET /candidate/applications/:id) with status history. */
export interface ApplicationDetail extends Application {
  history?: {
    id: string;
    fromStatus: ApplicationStatus | null;
    toStatus: ApplicationStatus;
    note: string | null;
    actorRole: string | null;
    createdAt: string;
  }[];
}

/* ------------------------------------------------------------ misc lists */

export interface CompanyJobListResponse {
  jobs: JobPost[];
  page: number;
  limit: number;
  total: number;
}

export interface Notification {
  id: string;
  channel: string;
  type: string;
  title: string;
  body: string | null;
  isRead: boolean;
  createdAt: string;
}

/* ----------------------------------------------------------- calibration */

export type CalibrationTestKey = 'PROOF_PREFERENCE' | 'COMPANY_SIZE' | 'COMP_VS_SECURITY';

export interface CalibrationOption {
  id: string;
  label: string;
  detail: string;
  meta: Record<string, unknown>;
}

export interface CalibrationTest {
  key: CalibrationTestKey;
  question: string;
  hint: string;
  options: [CalibrationOption, CalibrationOption];
}

export interface CalibrationResponse {
  tests: CalibrationTest[];
  completed: { testKey: CalibrationTestKey; choice: string; answeredAt: string }[];
  done: boolean;
  preferences: CalibrationPreferences;
}

/** Matching preferences derived from the calibration answers. */
export interface CalibrationPreferences {
  willingToBuildProof: boolean | null;
  prefersStartup: boolean | null;
  valuesSecurityOverComp: boolean | null;
  companySizePreference: 'STARTUP' | 'MNC' | null;
  compPriority: 'HIGH' | 'LOW' | null;
  strength: number;
  signals: string[];
}

export interface ApiErrorPayload {
  error: string;
  details?: unknown;
}

/* --------------------------------------------------------------- outreach */

export interface LeadgenFounder {
  name: string;
  title: string | null;
}

export interface LeadgenEmail {
  address: string;
  /** site_founder | site_pattern | generic | guess */
  tier: string;
  /** valid | invalid | catch_all | unknown | risky | greylisted */
  status: string;
  confidence: number;
}

/** Company/founder details from the leadgen service, matched by domain or name. */
export interface LeadgenContact {
  companyId: string;
  companyName: string;
  domain: string | null;
  linkedinUrl: string | null;
  founders: LeadgenFounder[];
  /** Best usable founder address, or null when only generic/guess mailboxes exist. */
  email: LeadgenEmail | null;
}

export interface ProofIdea {
  title: string;
  /** The JD line (or company/profile detail) this idea came from. */
  source: string;
  /** True when the source is an inference, not an explicit JD requirement. */
  inferred: boolean;
  whyItFits: string;
  skills: string[];
  steps: string[];
  deliverable: string;
}

export interface ProofIdeasResponse {
  ideas: ProofIdea[];
  generatedBy: 'gemini' | 'template';
}

export interface OutreachDraft {
  subject: string;
  body: string;
  /** LinkedIn message, at most 300 characters including whitespace. */
  dm: string;
}

export interface OutreachDraftResponse {
  draft: OutreachDraft;
  generatedBy: 'gemini' | 'template';
  founderName: string | null;
  founderEmail: string | null;
}

/** Fields accepted by PUT /candidate/profile. */
export interface ProfileUpdateInput {
  headline?: string | null;
  summary?: string | null;
  writingSamples?: string[];
  skills?: string[];
  resumeUrl?: string | null;
  extraContext?: string | null;
  location?: string | null;
  githubUrl?: string | null;
  linkedinUrl?: string | null;
  portfolioUrl?: string | null;
  phone?: string | null;
  yearsOfExperience?: number | null;
  graduationStatus?: string | null;
  graduationYear?: number | null;
  hideBelowComp?: boolean;
  experiences?: unknown[];
  educations?: unknown[];
  [key: string]: unknown;
}

/* ---------------------------------------------------------------- resume */

export interface SuggestedExperience {
  title?: string;
  company?: string;
  startDate?: string;
  endDate?: string;
  description?: string;
}

export interface SuggestedEducation {
  institution?: string;
  degree?: string;
  field?: string;
  graduationYear?: number;
}

/** Structured profile read from the uploaded resume. Nothing is saved automatically. */
export interface SuggestedProfile {
  headline?: string;
  summary?: string;
  skills: string[];
  location?: string;
  yearsOfExperience?: number;
  graduationStatus?: string;
  graduationYear?: number;
  githubUrl?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  phone?: string;
  experiences: SuggestedExperience[];
  educations: SuggestedEducation[];
}

export interface ResumeExtractResponse {
  suggestedProfile: SuggestedProfile | null;
  /** field -> verbatim resume line supporting it. Internal audit data, not shown in the UI. */
  sources?: Record<string, string>;
  reason?: string;
  warnings?: string[];
  /** Present when the AI was unavailable and only the automatic reader ran. */
  warning?: string;
  message?: string;
  meta?: { pages: number; totalPages: number; charCount: number; truncated: boolean };
  note?: string;
}
