import type {
  DeepTestCoverageSummary,
  DeepTestFindingRow,
  DeepTestInvestigation,
  DeepTestRequirementRow,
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
  DeepTestFindingDetailSchema,
  DeepTestFindingSummarySchema,
  DeepTestIdentityCheckSchema,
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
type FindingSummary = z.infer<typeof DeepTestFindingSummarySchema>
type FindingDetail = z.infer<typeof DeepTestFindingDetailSchema>
type Coverage = z.infer<typeof DeepTestCoverageSchema>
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
  const status = (finding.status ?? '').toLowerCase()
  if (status === 'validated' || status === 'confirmed') return 'confirmed'
  if (status === 'potential' || status === 'candidate' || status === 'likely') return 'likely'
  return 'unchecked'
}

export const mapReviewState = (raw: string | null | undefined): ReviewState => {
  const lower = (raw ?? '').toLowerCase()
  if (lower === 'completed' || lower === 'complete' || lower === 'finished') return 'finished'
  if (lower === 'running' || lower === 'active' || lower === 'in_progress') return 'running'
  if (lower === 'preparing' || lower === 'queued') return 'preparing'
  // A draft was never started and nothing will start it, so the page has to offer Review again.
  if (lower === 'paused' || lower === 'blocked' || lower === 'stuck' || lower === 'draft' || lower === 'created') {
    return 'stuck'
  }
  if (lower === 'cancelled' || lower === 'canceled' || lower === 'stopped') return 'stopped'
  if (lower === 'failed' || lower === 'error') return 'failed'
  return 'preparing'
}

/** Whether an investigation in this status runs, or has run, without anybody doing anything more. */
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

export const mapInvestigationToReview = (
  inv: DeepTestInvestigation,
  fallback: {
    id: string
    branch: string
    commit: string | null
    startedAt: string
    finishedAt: string | null
    state: string
  },
  findingCount: number,
): Review => {
  const status = inv.status || fallback.state
  const state = mapReviewState(status)
  // DeepTest sends no reason code, so the status is the one fact about why a review waits:
  // somebody paused it, or the engine could not finish it.
  const stuck = state === 'stuck' ? (status.toLowerCase() === 'paused' ? 'paused' as const : 'blocked' as const) : null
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
  return {
    id: inv.id || fallback.id,
    branch: inv.source?.ref || inv.source?.metadata?.ref || fallback.branch,
    commit: inv.source?.revision?.slice(0, 12) || fallback.commit || 'HEAD',
    startedAt: inv.started_at || inv.created_at || fallback.startedAt,
    finishedAt: inv.finished_at ?? inv.completed_at ?? fallback.finishedAt,
    findings: Math.max(findingCount, inv.progress?.findings?.total ?? 0),
    state,
    ...(stuck ? { stuck } : {}),
    parts: [{ kind: 'security', done, total: Math.max(total, done) }],
  }
}

const firstLocation = (finding: DeepTestFindingRow): string => {
  const ev = finding.evidence?.[0]
  const path = ev?.artifact_path || ev?.path || ev?.locator?.path || ''
  const line = ev?.locator?.start_line ?? ev?.locator?.lines?.[0]
  if (path) return line ? `${path}:${line}` : path
  const subjectKey = finding.subjects?.[0]?.key?.trim()
  if (subjectKey) return subjectKey
  return finding.requirement_key || 'repository'
}

export const mapFindingSummary = (
  finding: DeepTestFindingRow,
  ticket: { id: string; key: string; progress: TicketProgress } | null,
): FindingSummary => ({
  id: finding.id,
  title: finding.title,
  severity: mapSeverity(finding.severity),
  confidence: mapConfidence(finding),
  where: firstLocation(finding),
  ticket,
})

const mapEvidenceExcerpts = (finding: DeepTestFindingRow): CodeExcerpt[] =>
  (finding.evidence ?? [])
    .filter((item) => Boolean(item.artifact_path || item.path || item.locator?.path))
    .map((item) => {
      const path = item.artifact_path || item.path || item.locator?.path || 'unknown'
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

const splitParagraphs = (value: string | null | undefined, fallback: string): string[] => {
  const text = (value ?? '').trim()
  if (!text) return [fallback]
  return text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)
}

/** Nessie's fix targets, the ones `finding.target.*` names on the screen. "The next quarter" is counted as 90 days. */
const FIX_TARGET_DAYS: Record<Severity, number> = { critical: 2, high: 7, medium: 30, low: 90 }

/** The day a finding should be fixed by, counted from when it was found. */
export const fixDueAt = (foundAt: string, severity: Severity): string =>
  new Date(Date.parse(foundAt) + FIX_TARGET_DAYS[severity] * 24 * 60 * 60 * 1000).toISOString()

export const mapFindingDetail = (
  finding: DeepTestFindingRow,
  ticket: { id: string; key: string; progress: TicketProgress } | null,
): FindingDetail => {
  const severity = mapSeverity(finding.severity)
  const scoreMap: Record<Severity, { exploitability: number; exposure: number; impact: number }> = {
    critical: { exploitability: 5, exposure: 5, impact: 5 },
    high: { exploitability: 4, exposure: 4, impact: 4 },
    medium: { exploitability: 3, exposure: 3, impact: 3 },
    low: { exploitability: 2, exposure: 2, impact: 2 },
  }
  const foundAt = finding.created_at || new Date().toISOString()
  const reviewVerdict = (finding.review?.verdict ?? finding.review?.decision ?? '').toLowerCase()
  const reviewNotes = finding.review?.rationale || finding.review?.notes || ''
  let secondOpinion: FindingDetail['secondOpinion'] = { state: 'none' }
  if (reviewVerdict === 'agreed' || reviewVerdict === 'confirmed' || reviewVerdict === 'validated') {
    secondOpinion = {
      state: 'agreed',
      text: reviewNotes || 'Independent second reviewer confirmed the finding and verified its evidence.',
    }
  } else if (reviewVerdict === 'lowered' || reviewVerdict === 'downgraded') {
    secondOpinion = {
      state: 'lowered',
      from: mapSeverity(finding.review?.original_severity),
      text: reviewNotes || 'Independent second reviewer adjusted the severity after checking exploitability.',
    }
  }

  return {
    ...mapFindingSummary(finding, ticket),
    statement: finding.statement?.trim() || finding.title,
    rule: finding.requirement_key || finding.category || 'security',
    foundAt,
    fixBy: fixDueAt(foundAt, severity),
    scoring: scoreMap[severity],
    found: splitParagraphs(finding.statement, finding.title),
    impact: splitParagraphs(finding.impact, 'Confirmed weakness in the reviewed repository revision.'),
    path: [],
    fix: splitParagraphs(finding.recommendation, 'Remediate the identified weakness and rerun DeepTest to verify.'),
    evidence: mapEvidenceExcerpts(finding),
    checklist: [],
    secondOpinion,
  }
}

export const mapCoverage = (
  coverage: DeepTestCoverageSummary | null | undefined,
  requirements: DeepTestRequirementRow[],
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
    files: {
      total: discoveredTotal,
      checked: artifacts.accounted ?? artifacts.in_scope ?? 0,
      context: artifacts.context ?? 0,
      leftOut: artifacts.excluded ?? 0,
    },
    limits,
    rules,
  }
}
