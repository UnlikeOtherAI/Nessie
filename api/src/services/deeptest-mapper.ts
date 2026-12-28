import type {
  DeepTestCoverageSummary,
  DeepTestFindingRow,
  DeepTestInvestigation,
  DeepTestJob,
  DeepTestJobTrack,
  DeepTestReportRow,
  DeepTestRequirementRow,
  DeepTestReviewTrack,
  UoaOrgContractAgreement,
  UoaOrgContractDocument,
  UoaSelfKycStatus,
} from '@nessie/runtime'
import type { z } from 'zod'
import type {
  DeepTestAgreementDocumentSchema,
  DeepTestAgreementSchema,
  DeepTestCodeExcerptSchema,
  DeepTestConfidenceSchema,
  DeepTestCoverageSchema,
  DeepTestFindingAnnouncementSchema,
  DeepTestFindingDetailSchema,
  DeepTestFindingSummarySchema,
  DeepTestIdentityCheckSchema,
  DeepTestReportSchema,
  DeepTestReviewPartSchema,
  DeepTestReviewSchema,
  DeepTestReviewStateSchema,
  DeepTestSeveritySchema,
  DeepTestTicketProgressSchema,
} from '@nessie/schemas'

type IdentityCheck = z.infer<typeof DeepTestIdentityCheckSchema>
type Agreement = z.infer<typeof DeepTestAgreementSchema>
type AgreementDocument = z.infer<typeof DeepTestAgreementDocumentSchema>
type Severity = z.infer<typeof DeepTestSeveritySchema>
type Confidence = z.infer<typeof DeepTestConfidenceSchema>
type ReviewState = z.infer<typeof DeepTestReviewStateSchema>
type Review = z.infer<typeof DeepTestReviewSchema>
type ReviewPart = z.infer<typeof DeepTestReviewPartSchema>
type FindingSummary = z.infer<typeof DeepTestFindingSummarySchema>
export type FindingStanding = Pick<FindingSummary, 'decision' | 'ignored' | 'ticket'>
type FindingDetail = z.infer<typeof DeepTestFindingDetailSchema>
type FindingAnnouncement = z.infer<typeof DeepTestFindingAnnouncementSchema>
type Coverage = z.infer<typeof DeepTestCoverageSchema>
type Report = z.infer<typeof DeepTestReportSchema>
type TicketProgress = z.infer<typeof DeepTestTicketProgressSchema>
type CodeExcerpt = z.infer<typeof DeepTestCodeExcerptSchema>

export const mapUoaIdentityCheck = (kyc: UoaSelfKycStatus, fallbackName: string): IdentityCheck => {
  if (kyc.state === 'verified') {
    return {
      state: 'verified',
      at: kyc.verified_at ?? new Date().toISOString(),
      name: kyc.verified_name || fallbackName,
    }
  }
  if (kyc.state === 'checking') return { state: 'checking' }
  if (kyc.state === 'refused') {
    return { state: 'refused', reason: kyc.refusal_reason ?? 'unreadable' }
  }
  return { state: 'none' }
}

export const mapUoaAgreement = (agreement: UoaOrgContractAgreement): Agreement => {
  if (agreement.state === 'signed') {
    return {
      state: 'signed',
      at: agreement.signed_at,
      by: agreement.signed_by_name,
      role: agreement.signer_role,
    }
  }
  if (agreement.state === 'asked') {
    return {
      state: 'asked',
      askedAt: agreement.asked_at,
      askedName: agreement.asked_name,
    }
  }
  return { state: 'unsigned' }
}

export const mapUoaDocument = (doc: UoaOrgContractDocument): AgreementDocument => ({
  draft: doc.draft,
  revisedAt: doc.revised_at,
  version: doc.version,
  sections: doc.sections.map((section) => ({
    id: section.id,
    title: section.title,
    paragraphs: [...section.paragraphs],
  })),
})

export const mapSeverity = (raw: string | null | undefined): Severity => {
  const lower = (raw ?? '').toLowerCase()
  if (lower === 'critical') return 'critical'
  if (lower === 'high') return 'high'
  if (lower === 'low' || lower === 'info' || lower === 'informational') return 'low'
  return 'medium'
}

export const mapConfidence = (finding: Pick<DeepTestFindingRow, 'status' | 'classification'>): Confidence => {
  const classification = (finding.classification ?? 'supported').toLowerCase()
  if (classification === 'unresolved' || classification === 'insufficient_evidence') return 'unchecked'
  // Until it is validated, the second reviewer may still turn it down.
  return classification === 'supported' && (finding.status ?? '').toLowerCase() === 'validated' ? 'confirmed' : 'likely'
}

/** The same problem in every review that finds it; DeepTest compares two reviews by it too. */
export const findingLineage = (finding: Pick<DeepTestFindingRow, 'fingerprint' | 'id' | 'provenance'>): string =>
  finding.provenance?.lineage || finding.fingerprint || finding.id

const SETTLED_AWAY = new Set(['rejected', 'superseded', 'withdrawn'])

/** Whether DeepTest still holds the finding: one its second reviewer turned down is no finding. */
export const isStandingFinding = (finding: Pick<DeepTestFindingRow, 'status'>): boolean =>
  !SETTLED_AWAY.has((finding.status ?? '').toLowerCase())

export const mapReviewState = (raw: string | null | undefined): ReviewState => {
  const lower = (raw ?? '').toLowerCase()
  if (lower === 'completed' || lower === 'complete' || lower === 'finished') return 'finished'
  if (lower === 'running' || lower === 'active' || lower === 'in_progress') return 'running'
  if (lower === 'preparing' || lower === 'queued' || lower === 'created') return 'preparing'
  if (lower === 'blocked' || lower === 'stuck') return 'stuck'
  if (lower === 'paused' || lower === 'cancelled' || lower === 'canceled' || lower === 'stopped') return 'stopped'
  if (lower === 'failed' || lower === 'error') return 'failed'
  return 'preparing'
}

/** A review or track's state, marked `paused` when somebody can resume it. */
const reviewStanding = (raw: string | null | undefined): { paused?: true; state: ReviewState } => ({
  state: mapReviewState(raw),
  ...((raw ?? '').toLowerCase() === 'paused' ? { paused: true as const } : {}),
})

/** Whether a review in this status runs, or has run, without anybody doing anything more. */
export const reviewWillRun = (status: string | null | undefined): boolean => {
  const state = mapReviewState(status)
  return state === 'preparing' || state === 'running' || state === 'finished'
}

export const mapTaskStatusToTicketProgress = (status: string | null | undefined): TicketProgress => {
  const lower = (status ?? '').toLowerCase()
  if (lower === 'done' || lower === 'completed' || lower === 'closed') return 'fixed'
  if (lower === 'in_progress' || lower === 'doing' || lower === 'review') return 'doing'
  return 'todo'
}

export const mapJobTrackToPart = (track: DeepTestJobTrack): ReviewPart => {
  const decepticonStage =
    track.track === 'decepticon'
      ? (typeof track.decepticon?.detail?.stage === 'string'
          ? track.decepticon.detail.stage
          : track.decepticon?.status ?? null)
      : null
  const total =
    track.obligations.total > 0
      ? track.obligations.total
      : track.track === 'decepticon'
        ? 100
        : 0
  const done =
    track.obligations.total > 0
      ? track.obligations.done
      : track.track === 'decepticon'
        ? Math.round(Math.max(0, Math.min(1, track.completion)) * 100)
        : 0
  return {
    kind: track.track,
    investigationId: track.investigation_id,
    ...reviewStanding(track.status),
    done,
    total: Math.max(total, done),
    completion: Math.max(0, Math.min(1, track.completion)),
    findings: track.findings.total,
    statusReason: track.status_reason ?? null,
    decepticonStage,
  }
}

/** The branch a review read. One started at a commit names only that, and the commit is said beside it. */
export const reviewedBranch = (
  source: { ref?: string | null; revision?: string | null } | null | undefined, fallback: string,
): string => (source?.ref && !source.revision?.startsWith(source.ref) ? source.ref : fallback)

/** A commit as people read it. */
export const shortCommit = (commit: string | null | undefined): string => commit?.slice(0, 12) || 'HEAD'

export const mapJobToReview = (
  job: DeepTestJob,
  fallback: {
    id: string
    branch: string
    commit: string | null
    startedAt: string
    finishedAt: string | null
    state: string
  },
): Review => {
  const parts = job.tracks.map(mapJobTrackToPart)
  const scopeKind =
    job.partial?.kind === 'partial' || job.scope?.changed_since || job.scope?.changed_paths?.length
      ? ('partial' as const)
      : ('full' as const)
  return {
    id: job.id || fallback.id,
    jobId: job.id,
    tracks: job.selected_tracks,
    scopeKind,
    changedSince: job.partial?.changed_since ?? job.scope?.changed_since ?? null,
    branch: reviewedBranch(job.source, fallback.branch),
    commit: shortCommit(job.source.revision || fallback.commit),
    startedAt: job.started_at || job.created_at || fallback.startedAt,
    finishedAt: job.finished_at ?? fallback.finishedAt,
    findings: job.findings_total,
    ...reviewStanding(job.status || fallback.state),
    parts,
  }
}

export const mapInvestigationToReview = (
  inv: DeepTestInvestigation,
  fallback: {
    id: string
    branch: string
    commit: string | null
    startedAt: string
    finishedAt: string | null
    state: string
    jobId?: string | null
    tracks?: DeepTestReviewTrack[]
  },
  findingCount: number,
): Review => {
  const standing = reviewStanding(inv.status || fallback.state)
  const ob = inv.coverage?.obligations ?? inv.progress?.obligations
  const obByStatus = ob?.by_status ?? {}
  const terminalFromStatus =
    (obByStatus.satisfied ?? 0)
    + (obByStatus.violated ?? 0)
    + (obByStatus.inconclusive ?? 0)
    + (obByStatus.not_applicable ?? 0)
    + (obByStatus.waived ?? 0)
  const wi = inv.progress?.work_items
  const wiDone =
    (wi?.by_status?.done ?? 0)
    + (wi?.by_status?.completed ?? 0)
    + (wi?.by_status?.failed ?? 0)
    + (wi?.by_status?.cancelled ?? 0)
  const total = ob?.total ?? wi?.total ?? 0
  const done = ob?.terminal ?? (terminalFromStatus > 0 ? terminalFromStatus : wiDone)
  const tracks: DeepTestReviewTrack[] = fallback.tracks?.length ? fallback.tracks : ['security']
  return {
    id: fallback.jobId || inv.id || fallback.id,
    jobId: fallback.jobId ?? null,
    tracks,
    branch: reviewedBranch({ ...inv.source, ref: inv.source?.ref || inv.source?.metadata?.ref }, fallback.branch),
    commit: shortCommit(inv.source?.revision || fallback.commit),
    startedAt: inv.started_at || inv.created_at || fallback.startedAt,
    finishedAt: inv.finished_at ?? inv.completed_at ?? fallback.finishedAt,
    findings: Math.max(findingCount, inv.progress?.findings?.total ?? 0),
    ...standing,
    parts: tracks.map((kind) => ({
      kind,
      investigationId: inv.id || fallback.id,
      ...standing,
      done: kind === tracks[0] ? done : 0,
      total: kind === tracks[0] ? Math.max(total, done) : 0,
    })),
  }
}

export const mapReport = (row: DeepTestReportRow): Report => ({
  id: row.id,
  investigationId: row.investigation_id,
  jobId: row.job_id ?? null,
  track: row.track ?? null,
  format: row.format,
  status: row.status,
  contentType: row.content_type ?? null,
  sizeBytes: row.size_bytes ?? null,
  digest: row.digest ?? null,
  error: row.error ?? null,
  createdAt: row.created_at,
  completedAt: row.completed_at ?? null,
})

export const mapFindingAnnouncement = (raw: {
  event_seq: number
  event_type: 'finding.proposed' | 'finding.validated' | 'finding.rejected' | 'finding.updated'
  at: string
  job_id: string | null
  track: DeepTestReviewTrack | null
  investigation_id: string
  finding_id: string
  title: string
  severity: string | null
  status: string
  subjects?: Array<{ kind: string; key: string }>
}): FindingAnnouncement => ({
  eventSeq: raw.event_seq,
  eventType: raw.event_type,
  at: raw.at,
  jobId: raw.job_id ?? null,
  track: raw.track ?? null,
  investigationId: raw.investigation_id,
  findingId: raw.finding_id,
  title: findingTitle(raw),
  severity: mapSeverity(raw.severity),
  status: raw.status,
  where: findingPlace(raw),
})

type Evidence = NonNullable<DeepTestFindingRow['evidence']>[number]

const evidencePath = (item: Evidence | undefined): string =>
  item?.artifact_path || item?.path || item?.locator?.path || ''

/** Where the problem is: each quoted place, the proof first, without repeats. */
export const findingPlaces = (finding: Pick<DeepTestFindingRow, 'evidence'>): string[] => [...new Set(
  (finding.evidence ?? []).flatMap((item) => {
    const path = evidencePath(item)
    const line = item.locator?.start_line ?? item.locator?.lines?.[0]
    return path ? [line ? `${path}:${line}` : path] : []
  }),
)]

/**
 * The file a finding is about, if it is about one. An architecture finding is about a workflow, which is
 * named after the line it starts at.
 */
const aboutFile = ({ subjects = [] }: Pick<DeepTestFindingRow, 'subjects'>): string | undefined =>
  (subjects.find((subject) => subject.kind === 'file') ?? subjects.find((subject) => subject.key?.includes('/')))?.key

/**
 * The one place a finding is known by, empty when it is about no single one. A list of findings carries
 * what each is about and no evidence, so that is asked first: the list and the finding's own page name the
 * same place. The evidence adds the line in a file that is named without one.
 */
const findingPlace = (finding: Pick<DeepTestFindingRow, 'evidence' | 'subjects'>): string => {
  const about = aboutFile(finding)
  const places = findingPlaces(finding)
  return (about ? places.find((place) => place.startsWith(`${about}:`)) ?? about : places[0]) ?? ''
}

const AREA_DEPTH = 3

/**
 * The folder it is in, three levels at most, so that a large part of the code stays one group. The evidence
 * is left out: a list has none, and an import must put a finding in the epic its list promised.
 */
const findingArea = (finding: DeepTestFindingRow): string | null => {
  const folders = (aboutFile(finding) ?? '').split('/').slice(0, -1)
  return folders.length > 0 ? folders.slice(0, AREA_DEPTH).join('/') : null
}

/** A title is plain text everywhere it goes, a ticket's included. */
export const findingTitle = (finding: Pick<DeepTestFindingRow, 'title'>): string => finding.title.replaceAll('`', '')

export type FindingFrame = {
  standing: FindingStanding
  track?: DeepTestReviewTrack
  /** The rules' own titles, by key. */
  rules?: ReadonlyMap<string, string>
}

export const mapFindingSummary = (
  finding: DeepTestFindingRow,
  { rules, standing, track }: FindingFrame,
): FindingSummary => ({
  id: finding.id,
  title: findingTitle(finding),
  severity: mapSeverity(finding.severity),
  confidence: mapConfidence(finding),
  where: findingPlace(finding),
  ...(track || finding.track ? { track: (track ?? finding.track) as DeepTestReviewTrack } : {}),
  ...(finding.job_id !== undefined ? { jobId: finding.job_id } : {}),
  rule: finding.requirement_key
    ? {
        key: finding.requirement_key,
        title: finding.requirement?.title || rules?.get(finding.requirement_key) || finding.requirement_key,
      }
    : null,
  area: findingArea(finding),
  ...standing,
})

const mapEvidenceExcerpts = (finding: DeepTestFindingRow): CodeExcerpt[] =>
  (finding.evidence ?? [])
    .filter((item) => Boolean(evidencePath(item)))
    .map((item) => {
      const path = evidencePath(item)
      const startLine = Math.max(1, item.locator?.start_line ?? item.locator?.lines?.[0] ?? 1)
      const endLine = item.locator?.end_line ?? item.locator?.lines?.[1]
      const rawText = item.excerpt || item.content || item.summary || ''
      const lines = rawText ? rawText.split(/\r?\n/) : ['(verified reference in repository snapshot)']
      return {
        path,
        startLine,
        lines,
        ...(endLine && endLine >= startLine ? { highlight: [startLine, endLine] as [number, number] } : {}),
        verified: (item.verification ?? '').toLowerCase() === 'verified',
      }
    })

const splitParagraphs = (value: string | null | undefined): string[] =>
  (value ?? '').split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)

/** The published target for each severity, counted from when the finding was made. */
const FIX_WITHIN_DAYS: Record<Severity, number> = { critical: 2, high: 7, medium: 30, low: 90 }

const secondOpinionOf = (finding: DeepTestFindingRow, severity: Severity): FindingDetail['secondOpinion'] => {
  const text = finding.review?.rationale?.trim() ?? ''
  if (finding.review?.verdict === 'uphold') return { state: 'agreed', text }
  if (finding.review?.verdict === 'downgrade') {
    const revisions = finding.revisions ?? []
    const reviewed = revisions.map((revision) => revision.reason).lastIndexOf('review:downgrade')
    const before = revisions[reviewed - 1]?.snapshot?.severity
    // A reviewer can also lower only how certain it is, which the confidence already says.
    if (before && mapSeverity(before) !== severity) return { state: 'lowered', from: mapSeverity(before), text }
  }
  return { state: 'none' }
}

export const mapFindingDetail = (finding: DeepTestFindingRow, frame: FindingFrame): FindingDetail => {
  const severity = mapSeverity(finding.severity)
  const scoreMap: Record<Severity, { exploitability: number; exposure: number; impact: number }> = {
    critical: { exploitability: 5, exposure: 5, impact: 5 },
    high: { exploitability: 4, exposure: 4, impact: 4 },
    medium: { exploitability: 3, exposure: 3, impact: 3 },
    low: { exploitability: 2, exposure: 2, impact: 2 },
  }
  const foundAt = finding.created_at || new Date().toISOString()
  return {
    ...mapFindingSummary(finding, frame),
    // DeepTest writes one text, which `found` holds; its first words are the title.
    statement: findingTitle(finding),
    foundAt,
    fixBy: new Date(Date.parse(foundAt) + FIX_WITHIN_DAYS[severity] * 86_400_000).toISOString(),
    scoring: scoreMap[severity],
    found: splitParagraphs(finding.statement).filter((text) => text !== finding.title.trim()),
    impact: splitParagraphs(finding.impact),
    path: [],
    fix: splitParagraphs(finding.recommendation),
    evidence: mapEvidenceExcerpts(finding),
    checklist: [],
    secondOpinion: secondOpinionOf(finding, severity),
  }
}

export const mapCoverage = (
  coverage: DeepTestCoverageSummary | null | undefined,
  requirements: DeepTestRequirementRow[],
  /** Whether it read file by file. An architecture review follows workflows: a count of files says nothing there. */
  byFile = true,
): Coverage | null => {
  if (!coverage && requirements.length === 0) return null
  const artifacts = coverage?.artifacts ?? {}
  const coverageReqs = coverage?.requirements ?? coverage?.by_requirement ?? []
  const rules =
    requirements.length > 0
      ? requirements.map((req) => {
          const byStatus = req.obligations?.by_status ?? {}
          const passed = byStatus.satisfied ?? byStatus.passed ?? 0
          const problems = byStatus.violated ?? byStatus.failed ?? 0
          const undecided = (byStatus.blocked ?? 0) + (byStatus.inconclusive ?? 0) + (byStatus.open ?? 0)
          return {
            key: req.key,
            title: req.title || req.key,
            checked: req.obligations?.total ?? passed + problems + undecided,
            passed,
            problems,
            undecided,
          }
        })
      : coverageReqs.map((req) => {
          const byStatus = req.by_status ?? {}
          const passed = byStatus.satisfied ?? byStatus.passed ?? 0
          const problems = byStatus.violated ?? byStatus.failed ?? 0
          const undecided = (byStatus.blocked ?? 0) + (byStatus.inconclusive ?? 0) + (byStatus.open ?? 0)
          return {
            key: req.key,
            title: req.title || req.key,
            checked: req.total ?? passed + problems + undecided,
            passed,
            problems,
            undecided,
          }
        })

  const limits = [
    ...(coverage?.limitations ?? []),
    ...(coverage?.gaps ?? []).map((gap) => gap.message || gap.reason || '').filter(Boolean),
  ]

  const discoveredTotal =
    artifacts.discovered
    ?? artifacts.total
    ?? (artifacts.in_scope ?? 0) + (artifacts.context ?? 0) + (artifacts.excluded ?? 0)

  return {
    files: !byFile ? null : {
      total: discoveredTotal,
      checked: artifacts.accounted ?? artifacts.in_scope ?? 0,
      context: artifacts.context ?? 0,
      leftOut: artifacts.excluded ?? 0,
    },
    limits,
    rules,
  }
}
