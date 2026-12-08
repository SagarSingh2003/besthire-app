import { apiFetch, withQuery } from './client';
import type {
  Application,
  ApplicationDetail,
  ApplicationListResponse,
  ApplicationStatus,
  AuthResponse,
  CandidateInterest,
  CandidateJobDetail,
  CalibrationPreferences,
  CalibrationResponse,
  CalibrationTestKey,
  ChatResponse,
  Company,
  CompanyJobListResponse,
  Completeness,
  FeedResponse,
  HireRecord,
  HireStatus,
  JobListResponse,
  JobPost,
  LeadgenContact,
  Notification,
  OnboardingMatch,
  OnboardingMatchesResponse,
  OutreachDraftResponse,
  ProfileResponse,
  ProfileUpdateInput,
  ProofIdeasResponse,
  ProofOfWork,
  ResumeExtractResponse,
  User,
  WorkMode,
} from './types';

/* ------------------------------------------------------------------ auth */

export const authApi = {
  login: (email: string, password: string) =>
    apiFetch<AuthResponse>('/auth/login', { method: 'POST', body: { email, password } }),

  register: (input: { name: string; email: string; password: string; role: 'CANDIDATE' | 'COMPANY' }) =>
    apiFetch<AuthResponse>('/auth/register', { method: 'POST', body: input }),

  me: () => apiFetch<{ user: User }>('/auth/me'),

  logout: () => apiFetch<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
};

/* -------------------------------------------------------------- public */

export const publicApi = {
  jobs: (params: {
    search?: string;
    skill?: string;
    workMode?: WorkMode | '';
    location?: string;
    companyId?: string;
    page?: number;
    limit?: number;
  } = {}) => apiFetch<JobListResponse>(withQuery('/jobs', params)),

  job: (slugOrId: string) => apiFetch<{ job: JobPost }>(`/jobs/${encodeURIComponent(slugOrId)}`),
};

/* ----------------------------------------------------------- candidate */

export const candidateApi = {
  profile: () => apiFetch<ProfileResponse>('/candidate/profile'),

  updateProfile: (input: ProfileUpdateInput) =>
    apiFetch<ProfileResponse>('/candidate/profile', { method: 'PUT', body: input }),

  completeness: () => apiFetch<Completeness>('/candidate/profile/completeness'),

  /** Presigned PUT so the browser uploads the resume PDF straight to storage. */
  resumeUploadUrl: (input: { fileName: string; contentType: string; size: number }) =>
    apiFetch<{
      uploadUrl: string;
      objectKey: string;
      expiresIn: number;
      headers: Record<string, string>;
      maxBytes: number;
    }>('/candidate/resume/upload-url', { method: 'POST', body: input }),

  resumeComplete: (objectKey: string, fileName?: string) =>
    apiFetch<{ resume: { status: string; fileName: string | null; uploadedAt: string | null } }>(
      '/candidate/resume/complete',
      { method: 'POST', body: fileName ? { objectKey, fileName } : { objectKey } },
    ),

  /** Fallback upload through the API when browser->storage uploads are blocked (bucket CORS). */
  resumeUpload: (file: File) =>
    apiFetch<{
      objectKey: string;
      resume: { status: string; fileName: string | null; uploadedAt: string | null };
    }>(`/candidate/resume/file?fileName=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }),

  /** Reads the uploaded resume and returns a suggested profile (never saved). */
  resumeExtract: () => apiFetch<ResumeExtractResponse>('/candidate/resume/extract', { method: 'POST' }),

  /** Same extraction from pasted text - works when the PDF has no readable text. */
  resumeExtractText: (text: string) =>
    apiFetch<ResumeExtractResponse>('/candidate/resume/extract-text', {
      method: 'POST',
      body: { text },
    }),

  /** Short-lived download link for the uploaded resume. */
  resumeUrl: () => apiFetch<{ url: string; expiresIn: number }>('/candidate/resume/url'),

  deleteResume: () => apiFetch<{ ok: boolean }>('/candidate/resume', { method: 'DELETE' }),

  feed: (params: { page?: number; limit?: number } = {}) =>
    apiFetch<FeedResponse>(withQuery('/candidate/feed', params)),

  /** Constrained agent: search jobs, fit-check or apply to the selected job. */
  chat: (input: {
    message: string;
    selectedJobId?: string | null;
    applyContext?: { jobId: string; answers: Record<string, unknown> } | null;
  }) => apiFetch<ChatResponse>('/candidate/chat', { method: 'POST', body: input }),

  job: (slugOrId: string) =>
    apiFetch<CandidateJobDetail>(`/candidate/jobs/${encodeURIComponent(slugOrId)}`),

  /** Founder/company details from leadgen for this job (null when not found). */
  contact: (jobId: string) =>
    apiFetch<{ contact: LeadgenContact | null }>(
      `/candidate/jobs/${encodeURIComponent(jobId)}/contact`,
    ),

  /** 3 small proof-of-work ideas sourced from the JD, with build steps. */
  proofIdeas: (jobId: string) =>
    apiFetch<ProofIdeasResponse>(
      `/candidate/jobs/${encodeURIComponent(jobId)}/proof-ideas`,
      { method: 'POST' },
    ),

  /** A cold email in the candidate's style (needs a writing sample on the profile). */
  outreachDraft: (jobId: string) =>
    apiFetch<OutreachDraftResponse>(
      `/candidate/jobs/${encodeURIComponent(jobId)}/outreach-draft`,
      { method: 'POST' },
    ),

  setInterest: (jobId: string, decision: 'YES' | 'NO') =>
    apiFetch<{ interest: unknown }>('/candidate/interests', {
      method: 'POST',
      body: { jobId, decision },
    }),

  interests: () => apiFetch<{ interests: CandidateInterest[] }>('/candidate/interests'),

  /** A/B job pair used for onboarding calibration (empty until jobs are published). */
  onboardingMatches: () =>
    apiFetch<OnboardingMatchesResponse>('/candidate/onboarding/matches'),

  onboardingChoice: (input: {
    jobAId: string;
    jobBId: string;
    selected: 'A' | 'B' | 'NEITHER' | 'BOTH';
  }) =>
    apiFetch<{
      saved: CandidateInterest[];
      nextMatches: OnboardingMatch[];
      canCalibrate: boolean;
    }>('/candidate/onboarding/choice', { method: 'POST', body: input }),

  prefill: (jobId: string) =>
    apiFetch<{
      job: Pick<JobPost, 'id' | 'title' | 'slug' | 'skills'>;
      prefilled: Record<string, unknown>;
      missing: CandidateJobDetail['prefill']['missing'];
      fit: CandidateJobDetail['fit'];
      candidateProofs: ProofOfWork[];
      missingProofRequirements: CandidateJobDetail['prefill']['missingProofRequirements'];
    }>(`/applications/prefill/${encodeURIComponent(jobId)}`),

  apply: (input: { jobId: string; proofIds?: string[]; answers?: Record<string, unknown> }) =>
    apiFetch<{ application: Application }>('/applications', {
      method: 'POST',
      body: { proofIds: [], answers: {}, ...input },
    }),

  applications: () => apiFetch<{ applications: Application[] }>('/candidate/applications'),

  /** Full application detail with status history and hire record. */
  applicationDetail: (applicationId: string) =>
    apiFetch<{ application: ApplicationDetail }>(
      `/candidate/applications/${encodeURIComponent(applicationId)}`,
    ),

  withdraw: (applicationId: string) =>
    apiFetch<{ application: Application }>(
      `/candidate/applications/${encodeURIComponent(applicationId)}/withdraw`,
      { method: 'POST' },
    ),

  proofs: () => apiFetch<{ proofs: ProofOfWork[] }>('/candidate/proofs'),

  addProof: (input: { url: string; description: string }) =>
    apiFetch<{ proof: ProofOfWork }>('/candidate/proofs', { method: 'POST', body: input }),

  updateProof: (proofId: string, input: { url?: string; description?: string }) =>
    apiFetch<{ proof: ProofOfWork }>(`/candidate/proofs/${encodeURIComponent(proofId)}`, {
      method: 'PUT',
      body: input,
    }),

  deleteProof: (proofId: string) =>
    apiFetch<{ ok: boolean }>(`/candidate/proofs/${encodeURIComponent(proofId)}`, {
      method: 'DELETE',
    }),

  hires: () => apiFetch<{ hires: HireRecord[] }>('/candidate/hires'),

  /** Second half of dual confirmation: the candidate says they actually joined. */
  confirmJoining: (hireId: string, joiningDate?: string) =>
    apiFetch<{ hire: HireRecord }>(
      `/candidate/hires/${encodeURIComponent(hireId)}/confirm-joining`,
      { method: 'POST', body: joiningDate ? { joiningDate } : {} },
    ),

  /** Candidate says they did not join (protects admin from verifying a phantom hire). */
  declineHire: (hireId: string) =>
    apiFetch<{ hire: HireRecord }>(
      `/candidate/hires/${encodeURIComponent(hireId)}/decline`,
      { method: 'POST' },
    ),

  calibration: () => apiFetch<CalibrationResponse>('/candidate/calibration'),

  answerCalibration: (testKey: CalibrationTestKey, optionId: string) =>
    apiFetch<{ saved: { testKey: CalibrationTestKey; choice: string }; preferences: Record<string, unknown> }>(
      '/candidate/calibration/response',
      { method: 'POST', body: { testKey, optionId } },
    ),

  calibrationPreferences: () =>
    apiFetch<{ preferences: CalibrationPreferences }>('/candidate/calibration/preferences'),
};

/* ------------------------------------------------------------- company */

export interface CompanyProfileInput {
  name: string;
  website?: string | null;
  domain?: string | null;
  industry?: string | null;
  description?: string | null;
}

export interface JobInput {
  title: string;
  description: string;
  skills: string[];
  niceToHaveSkills?: string[];
  workMode: WorkMode;
  location?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  experienceLevel?: string | null;
  experienceMin?: number | null;
  experienceMax?: number | null;
  status?: 'DRAFT' | 'PUBLISHED';
  directApplyUrl?: string | null;
  assignment?: string | null;
  proofRequirements?: { skill?: string; type?: string; description?: string; required?: boolean }[];
}

export interface AssignmentInput {
  title: string;
  description: string;
  skills?: string[];
  /** Optional tweak request; treated as data by the backend prompt. */
  comment?: string;
}

export const companyApi = {
  profile: () => apiFetch<{ company: Company }>('/company/profile'),

  saveProfile: (input: CompanyProfileInput) =>
    apiFetch<{ company: Company }>('/company/profile', { method: 'POST', body: { ...input } }),

  jobs: (params: { status?: string; page?: number; limit?: number } = {}) =>
    apiFetch<CompanyJobListResponse>(withQuery('/company/jobs', params)),

  createJob: (input: JobInput) =>
    apiFetch<{ job: JobPost }>('/company/jobs', { method: 'POST', body: { ...input } }),

  updateJob: (jobId: string, input: Partial<JobInput>) =>
    apiFetch<{ job: JobPost }>(`/company/jobs/${encodeURIComponent(jobId)}`, {
      method: 'PATCH',
      body: { ...input },
    }),

  /** Drafts (or redrafts) a screening assignment from the job details + an optional tweak. */
  generateAssignment: (input: AssignmentInput) =>
    apiFetch<{ assignment: string; generatedBy: 'gemini' }>('/company/jobs/assignment', {
      method: 'POST',
      body: { ...input },
    }),

  publishJob: (jobId: string) =>
    apiFetch<{ job: JobPost }>(`/company/jobs/${encodeURIComponent(jobId)}/publish`, {
      method: 'POST',
    }),

  closeJob: (jobId: string) =>
    apiFetch<{ job: JobPost }>(`/company/jobs/${encodeURIComponent(jobId)}/close`, {
      method: 'POST',
    }),

  applications: (params: {
    status?: ApplicationStatus | '';
    jobId?: string;
    hasProof?: boolean;
    minPriority?: number;
    page?: number;
    limit?: number;
  } = {}) =>
    apiFetch<ApplicationListResponse>(
      withQuery('/company/applications', {
        ...params,
        hasProof: params.hasProof === undefined ? undefined : String(params.hasProof),
      }),
    ),

  /** Short-lived, forced-download URL for the resume on an application. */
  applicationResume: (applicationId: string) =>
    apiFetch<{ url: string; fileName: string; expiresIn: number }>(
      `/company/applications/${encodeURIComponent(applicationId)}/resume`,
    ),

  updateApplicationStatus: (applicationId: string, status: ApplicationStatus, note?: string) =>    apiFetch<{ application: Application }>(
      `/company/applications/${encodeURIComponent(applicationId)}/status`,
      { method: 'PATCH', body: { status, ...(note ? { note } : {}) } },
    ),

  /** Marks a candidate hired through BestHire (fee is computed server-side). */
  hire: (applicationId: string, input: { annualSalary: number; joiningDate?: string; title?: string; acceptFee: boolean }) =>
    apiFetch<{ hire: HireRecord }>(
      `/company/applications/${encodeURIComponent(applicationId)}/hire`,
      { method: 'POST', body: input },
    ),

  hires: (status?: HireStatus) =>
    apiFetch<{ hires: HireRecord[]; totalFees: number }>(
      withQuery('/company/hires', { status }),
    ),
};

/* ------------------------------------------------------- notifications */

export const notificationsApi = {
  list: () => apiFetch<{ notifications: Notification[] }>('/notifications'),

  markRead: (id: string) =>
    apiFetch<{ notification: Notification }>(`/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    }),

  markAllRead: () => apiFetch<{ ok: boolean }>('/notifications/read-all', { method: 'POST' }),
};
