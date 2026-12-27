/**
 * What the DeepTest screens are drawn from.
 *
 * DeepTest itself is headless: it reads a repository, records each weakness it
 * can prove and says how thoroughly it looked. These shapes are that output in
 * the words a person reads on the screen, not the engine's own records. Where a
 * field restates an engine value the comment names it, so the read that fills
 * these in has one place to map from.
 *
 * Who a person is, whether their identity was checked and who signed for the
 * organisation belong to UnlikeOtherAI's sign-in service. Nessie shows them
 * and keeps none of them.
 */

/** Why Stripe could not verify somebody, in terms the person can act on. */
export type IdentityRefusal = 'cancelled' | 'expired' | 'mismatch' | 'unreadable'

/** One person's identity check. Everyone who opens a security project has passed it. */
export type IdentityCheck =
  | { state: 'none' }
  | { state: 'checking' }
  | { state: 'refused'; reason: IdentityRefusal }
  | { at: string; name: string; state: 'verified' }

/** The organisation's agreement. One person signs once, for every team in it. */
export type Agreement =
  | { state: 'unsigned' }
  /** Somebody was asked to sign and has not yet. */
  | { askedAt: string; askedName: string; state: 'asked' }
  | { at: string; by: string; role: string; state: 'signed' }

/** A security project somebody added the reader to: its name, never anything it holds. */
export type WaitingProject = { addedAt: string; addedBy: string; id: string; name: string }

export type DeepTestAccess = {
  agreement: Agreement
  identity: IdentityCheck
  /** The organisation as the agreement names it. */
  organisation: string
  /** Security projects the reader was added to and cannot open until their identity is verified. */
  waiting?: readonly WaitingProject[]
  /** The reader, as their account names them. */
  viewerName: string
}

/** May this person open security projects and start one? */
export const hasDeepTestAccess = (access: DeepTestAccess): boolean =>
  access.identity.state === 'verified' && access.agreement.state === 'signed'

export type AgreementSection = { id: string; paragraphs: readonly string[]; title: string }

export type AgreementDocument = {
  /** Shown above the text while it is not the final wording. */
  draft: boolean
  revisedAt: string
  sections: readonly AgreementSection[]
  version: string
}

/** The four bands of DeepTest's published scoring method. */
export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export type Severity = (typeof SEVERITIES)[number]

/** Parallel review tracks a job can run (any 1, 2, or all 3). */
export const REVIEW_TRACKS = ['security', 'decepticon', 'architecture'] as const
export type ReviewPartKind = (typeof REVIEW_TRACKS)[number]

/**
 * How sure DeepTest is, scored apart from severity: shown working, strong
 * evidence without a demonstration, or a pattern it could not check.
 */
export type Confidence = 'confirmed' | 'likely' | 'unchecked'

/**
 * Where the finding's ticket stands on the project's board. `fixed` is the
 * team's word for it; `verified` is DeepTest's, once a later review has
 * checked the fix.
 */
export type TicketProgress = 'doing' | 'fixed' | 'todo' | 'verified'

export type FindingTicket = { id?: string; key: string; progress: TicketProgress }

/** What was decided about a finding: nothing yet, a ticket was made for it, or it was put aside. */
export type FindingDecision = 'ignored' | 'new' | 'ticket'

export type FindingSummary = {
  /** The folder it is in, at most three levels deep; null when it is about no one file. */
  area: string | null
  confidence: Confidence
  decision: FindingDecision
  id: string
  /** Who put it aside, and when; null unless its decision is `ignored`. */
  ignored: { at: string; by: string | null } | null
  jobId?: string | null
  /** The rule of the review this breaks. */
  rule: { key: string; title: string } | null
  severity: Severity
  /** The finding's ticket on the project's board; null until somebody creates one. */
  ticket: FindingTicket | null
  title: string
  /** Which review track found this issue. */
  track?: ReviewPartKind
  /** The first place it was found, as `path:line`. */
  where: string
}

export type CodeExcerpt = {
  /** First and last highlighted line numbers. */
  highlight?: readonly [number, number]
  lines: readonly string[]
  path: string
  startLine: number
  /** DeepTest compared the excerpt with the code at the reviewed commit. */
  verified: boolean
}

export type SecondOpinion =
  | { state: 'agreed'; text: string }
  | { from: Severity; state: 'lowered'; text: string }
  /** Below the level that gets a second reviewer. */
  | { state: 'none' }

export type FindingDetail = FindingSummary & {
  /** Each step has passed, failed or not been rechecked since the fix. */
  checklist: ReadonlyArray<{ passed: boolean | null; text: string }>
  evidence: readonly CodeExcerpt[]
  fix: readonly string[]
  fixBy: string
  fixExample?: CodeExcerpt
  found: readonly string[]
  foundAt: string
  impact: readonly string[]
  /** How somebody would use it, one step after another. */
  path: readonly string[]
  /** Each scored out of five by the published method. */
  scoring: { exploitability: number; exposure: number; impact: number }
  secondOpinion: SecondOpinion
  /** One sentence: what is wrong. */
  statement: string
}

/** A review's state, from the engine's investigation status. */
export type ReviewState = 'failed' | 'finished' | 'preparing' | 'running' | 'stopped' | 'stuck'

/** Why a review cannot continue without somebody: DeepTest can no longer read the repository. */
export type StuckReason = 'access'

/** One parallel track within a review, with its own independent progress and state. */
export type ReviewPart = {
  completion?: number
  decepticonStage?: string | null
  done: number
  findings?: number
  investigationId?: string
  kind: ReviewPartKind
  /** Somebody paused this track; resuming carries on where it stopped. */
  paused?: boolean
  state?: ReviewState
  statusReason?: string | null
  total: number
}

/** What a track's card says about why it stands still. */
export type TrackReason =
  | { count: number; kind: 'unfinished' }
  | { kind: 'noRules' }
  | { kind: 'said'; text: string }

/**
 * Why a track needs somebody, failed or has not started. The two reasons people meet most have words
 * of their own, because the engine's are written for whoever runs DeepTest; any other is shown as it is.
 */
export const trackReason = (part: ReviewPart, state: ReviewState): TrackReason | null => {
  if (state === 'failed' && part.decepticonStage === 'misconfigured') return { kind: 'noRules' }
  if (state === 'stuck' && part.total > part.done) return { count: part.total - part.done, kind: 'unfinished' }
  // The engine writes a reason for every state; only these need one.
  const needed = state === 'failed' || state === 'preparing' || state === 'stuck'
  return needed && part.statusReason ? { kind: 'said', text: part.statusReason } : null
}

export type Review = {
  branch: string
  changedSince?: string | null
  commit: string
  finishedAt: string | null
  findings: number
  id: string
  jobId?: string | null
  parts: readonly ReviewPart[]
  /** Somebody paused it; its state is then `stopped`. */
  paused?: boolean
  scopeKind?: 'full' | 'partial'
  startedAt: string
  state: ReviewState
  stuck?: StuckReason
  tracks?: readonly ReviewPartKind[]
}

export type DeepTestReport = {
  completedAt: string | null
  contentType: string | null
  createdAt: string
  digest: string | null
  error: string | null
  format: string
  id: string
  investigationId: string
  jobId?: string | null
  sizeBytes: number | null
  status: 'failed' | 'ready' | 'rendering' | 'requested'
  track?: ReviewPartKind | null
}

export type FindingAnnouncement = {
  at: string
  eventSeq: number
  eventType: 'finding.proposed' | 'finding.rejected' | 'finding.updated' | 'finding.validated'
  findingId: string
  investigationId: string
  jobId: string | null
  severity: Severity
  status: string
  title: string
  track: ReviewPartKind | null
  where: string
}

/**
 * How long a page waits before it opens the live stream again. A dropped stream comes back in seconds;
 * one DeepTest keeps refusing is asked for less and less, down to once a minute, while the page
 * goes on reading the project at its usual pace.
 */
export const liveRetryDelayMs = (refusedInARow: number): number => Math.min(60_000, 2_500 * 2 ** refusedInARow)

/**
 * One line per finding, newest first. DeepTest announces a finding when it is found, checked and
 * changed. Only the first is news: the others bring its line up to date, and a rejection removes it.
 */
export const withAnnouncement = (
  current: readonly FindingAnnouncement[],
  finding: FindingAnnouncement,
): FindingAnnouncement[] => {
  if (finding.eventType === 'finding.rejected') {
    return current.filter((item) => item.findingId !== finding.findingId)
  }
  if (current.some((item) => item.findingId === finding.findingId)) {
    return current.map((item) => (item.findingId === finding.findingId ? finding : item))
  }
  return finding.eventType === 'finding.proposed' ? [finding, ...current].slice(0, 50) : [...current]
}

export type InferenceId = 'external' | 'nessie'

/** Where a review's AI may run. One that is not available yet is shown and cannot be chosen. */
export type InferenceOption = { available: boolean; id: InferenceId }

/** A repository as somebody gives it. Without `token` the stored one stays, while the address does too. */
export type RepositoryInput = { branch: string; host: RepositoryHost; repository: string; token?: string | null }

export type ReviewLaunchConfig = {
  decepticon?: {
    approveRoe?: string
    instruction?: string
    target?: string
    workspace?: string
  }
  inference?: InferenceId
  /** Given with a project's first review, or to have it read another repository from now on. */
  repository?: RepositoryInput
  scope?: {
    changedSince?: string
  }
  tracks?: ReviewPartKind[]
}

export type RepositoryHost = 'git' | 'github' | 'gitlab'

export type SecurityProject = {
  defaultTracks?: readonly ReviewPartKind[]
  decepticonTarget?: string | null
  id: string
  name: string
  /** Findings whose fix no review has verified yet, by severity. */
  open: Record<Severity, number>
  repository: { branch: string; host: RepositoryHost; label: string }
  /** The latest review; null before the first. */
  review: Review | null
}

/**
 * The project a review page is about: a security project, or an ordinary one whose architecture is
 * reviewed. An ordinary one has no repository until its first review.
 */
export type ReviewProject = Omit<SecurityProject, 'repository'> & {
  /** Whether the reader may start reviews and decide about findings. */
  canEdit: boolean
  repository: (SecurityProject['repository'] & { hasToken: boolean }) | null
  security: boolean
}

/** One rule of the review and what its checks came to. */
export type CoverageRule = {
  checked: number
  key: string
  passed: number
  problems: number
  title: string
  undecided: number
}

export type Coverage = {
  /** Null for an architecture review, which follows workflows and not files. */
  files: { checked: number; context: number; leftOut: number; total: number } | null
  /** What the review cannot tell the reader, in sentences. */
  limits: readonly string[]
  rules: readonly CoverageRule[]
}

export type AccessPersonState = 'checking' | 'invited' | 'refused' | 'verified'

/** Somebody in a security project, and whether they can open it yet. */
export type AccessPerson = {
  id: string
  name: string
  projects: readonly string[]
  state: AccessPersonState
  /** When they verified; absent until they have. */
  verifiedAt?: string
}

/** Share of a review's checks that are done, 0 to 1. */
export const reviewProgress = (review: Review): number => {
  const total = review.parts.reduce((sum, part) => sum + part.total, 0)
  if (total === 0) {
    if (!review.parts.length) return 0
    const avg = review.parts.reduce((sum, part) => sum + (part.completion ?? 0), 0) / review.parts.length
    return Math.max(0, Math.min(1, avg))
  }
  return review.parts.reduce((sum, part) => sum + part.done, 0) / total
}

export const partProgress = (part: ReviewPart): number => {
  if (typeof part.completion === 'number') return Math.max(0, Math.min(1, part.completion))
  if (part.total <= 0) return part.state === 'finished' ? 1 : 0
  return Math.max(0, Math.min(1, part.done / part.total))
}

export const openFindingCount = (project: Pick<SecurityProject, 'open'>): number =>
  SEVERITIES.reduce((sum, severity) => sum + project.open[severity], 0)
