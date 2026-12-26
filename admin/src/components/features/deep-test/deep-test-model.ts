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

export type FindingTicket = { key: string; progress: TicketProgress }

export type FindingSummary = {
  confidence: Confidence
  id: string
  severity: Severity
  /** The finding's ticket on the project's board; null until somebody creates one. */
  ticket: FindingTicket | null
  title: string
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
  /** The rule of the review this breaks. */
  rule: string
  /** Each scored out of five by the published method. */
  scoring: { exploitability: number; exposure: number; impact: number }
  secondOpinion: SecondOpinion
  /** One sentence: what is wrong. */
  statement: string
}

/** A review's state, from the engine's investigation status. */
export type ReviewState = 'failed' | 'finished' | 'preparing' | 'running' | 'stopped' | 'stuck'

/** Why a review waits for somebody: the engine could not finish it, or it was paused in DeepTest. */
export type StuckReason = 'blocked' | 'paused'

export type ReviewPartKind = 'architecture' | 'security'

/** One kind of check within a review, with how far it has got. */
export type ReviewPart = { done: number; kind: ReviewPartKind; total: number }

export type Review = {
  branch: string
  commit: string
  finishedAt: string | null
  findings: number
  id: string
  parts: readonly ReviewPart[]
  startedAt: string
  state: ReviewState
  stuck?: StuckReason
}

export type RepositoryHost = 'git' | 'github' | 'gitlab'

export type SecurityProject = {
  id: string
  name: string
  /** Findings whose fix no review has verified yet, by severity. */
  open: Record<Severity, number>
  repository: { branch: string; host: RepositoryHost; label: string }
  /** The latest review; null before the first. */
  review: Review | null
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
  files: { checked: number; context: number; leftOut: number; total: number }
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
  if (total === 0) return 0
  return review.parts.reduce((sum, part) => sum + part.done, 0) / total
}

export const openFindingCount = (project: SecurityProject): number =>
  SEVERITIES.reduce((sum, severity) => sum + project.open[severity], 0)
