import type {
  DeepWaterBriefAnalysis,
  DeepWaterBriefSettingKey,
  DeepWaterDeliveryBlockedReason,
  DeepWaterProgressPhase,
  DeepWaterReportKind,
  DeepWaterResearchReadinessState,
  DeepWaterResearchRunView,
  DeepWaterResearchRunViewStatus,
} from '@nessie/schemas'
import type { PillTone } from '../../primitives/Pill'
import { deepWaterText } from './deep-water-text'

/**
 * What a person reads about a DeepWater research, in one place, so the card,
 * the brief dialog, Knowledge › Research and the composer button never say two
 * different things. UK English, plain, second person, and never a vendor,
 * model, price or infrastructure name (nessie.md §7.2).
 */

export const researchStatusLabel = (
  status: DeepWaterResearchRunViewStatus,
  stages: DeepWaterResearchRunView['stages'] = null,
): string => {
  const active = stages?.filter((stage) => stage.state === 'active').at(-1)
  if (active && (status === 'running' || status === 'starting')) return deepWaterText(`stages.active.${active.id}`)
  return deepWaterText(`status.${({ cancelled: 'cancelled', completed: 'finished', drafting: 'drafting', failed: 'failed', running: 'researching', starting: 'starting' })[status]}`)
}

export const STATUS_TONE: Record<DeepWaterResearchRunViewStatus, PillTone> = {
  cancelled: 'muted',
  completed: 'success',
  drafting: 'accent',
  failed: 'danger',
  running: 'accent',
  starting: 'accent',
}

/** Terminal views: nothing more will happen to the research itself. */
export const isResearchFinished = (status: DeepWaterResearchRunViewStatus): boolean =>
  status === 'completed' || status === 'failed' || status === 'cancelled'

/** The research's name: its title once DeepWater has written one, its question until then. */
export const researchName = (run: Pick<DeepWaterResearchRunView, 'title' | 'topic'>): string =>
  run.title?.trim() || run.topic.trim() || deepWaterText('run.defaultName')

/**
 * The one line a drafting research carries under its name: who is agreeing the
 * brief. Null once it is launched — the outcome says where it stands then.
 */
export const researchStatusLine = (
  run: Pick<DeepWaterResearchRunView, 'origin' | 'requestedByUserId' | 'status'>,
  meUserId: string | null,
): string | null => {
  if (run.status !== 'drafting') return null
  if (run.origin.kind === 'agent') return deepWaterText('status.agentAgreeing')
  return run.requestedByUserId === meUserId
    ? deepWaterText('status.youAgreeing')
    : deepWaterText('status.briefAgreeing')
}

/**
 * What one page of Knowledge › Research shows. The server reads a bounded
 * number of rows per request and leaves out the ones this viewer may not see
 * (nessie.md §7.1), so a page can come back short — even empty — while there is
 * more further back: only the first page, empty with nothing further, means
 * the viewer has no research yet.
 */
export type ResearchListPage =
  | { kind: 'rows' }
  | { kind: 'no_research' }
  | { kind: 'nothing_here'; note: string }

export const researchListPage = (page: { count: number; hasMore: boolean; index: number }): ResearchListPage => {
  if (page.count > 0) return { kind: 'rows' }
  if (page.hasMore) {
    return {
      kind: 'nothing_here',
      note: deepWaterText('list.nothingFirstPage'),
    }
  }
  if (page.index === 0) return { kind: 'no_research' }
  return { kind: 'nothing_here', note: deepWaterText('list.nothingOlder') }
}

/** "Continue the brief" for the requester still agreeing it; "View brief" for everyone else. */
export const briefDoorwayLabel = (run: Pick<DeepWaterResearchRunView, 'status' | 'viewer'>): string =>
  deepWaterText(run.status === 'drafting' && run.viewer.canEdit ? 'brief.continue' : 'brief.view')

/**
 * "full report" only when DeepWater wrote the full report; a summary is always
 * called a summary, and an unknown kind is the neutral "report" (amendments N10).
 */
export const reportNoun = (kind: DeepWaterReportKind | null): string =>
  deepWaterText(kind === 'full' ? 'report.full' : kind === 'summary' ? 'report.summary' : 'report.report')

export const downloadReportLabel = (kind: DeepWaterReportKind | null): string =>
  deepWaterText(kind === 'summary' ? 'report.downloadSummary' : 'report.download')

/** The one line a summary carries everywhere it is shown (card, reply, list). */
export const SUMMARY_NOTE = deepWaterText('report.summaryNote')

export const sourcesLabel = (count: number | null): string | null =>
  count === null ? null : deepWaterText('sources.count', { count })

/**
 * Why a research's result could not be saved to Documents, and what to do
 * about it — said to the person who asked for it, whose remedy it is.
 */
const BLOCKED_REASON_COPY_FOR_REQUESTER: Record<DeepWaterDeliveryBlockedReason, string> = {
  knowledge_destination_unavailable: deepWaterText('delivery.requester.destination'),
  ledger_unavailable: deepWaterText('delivery.requester.unavailable'),
  report_expired: deepWaterText('delivery.reportExpired'),
  report_malformed: deepWaterText('delivery.reportUnreadable'),
  requester_identity_changed: deepWaterText('delivery.requester.identityChanged'),
}

/**
 * The same, for everyone else who can see the research: the server tells every
 * viewer why, but the remedy — Retry, signing in again — is only the
 * requester's, so nobody else is told to do it.
 */
const BLOCKED_REASON_COPY_FOR_OTHERS: Record<DeepWaterDeliveryBlockedReason, string> = {
  knowledge_destination_unavailable: deepWaterText('delivery.others.destination'),
  ledger_unavailable: deepWaterText('delivery.others.destination'),
  report_expired: deepWaterText('delivery.reportExpired'),
  report_malformed: deepWaterText('delivery.reportUnreadable'),
  requester_identity_changed: deepWaterText('delivery.others.identityChanged'),
}

/** A blocked delivery, in the words for this viewer: the remedy for its requester, a plain account for anyone else. */
export const blockedReasonCopy = (
  reason: DeepWaterDeliveryBlockedReason,
  run: Pick<DeepWaterResearchRunView, 'requestedByUserId' | 'viewer'>,
  meUserId: string | null,
): string => {
  const requester = run.viewer.canRetryDelivery
    || (run.requestedByUserId !== null && run.requestedByUserId === meUserId)
  return (requester ? BLOCKED_REASON_COPY_FOR_REQUESTER : BLOCKED_REASON_COPY_FOR_OTHERS)[reason]
}

/** A withdrawn original source needs an explicit new brief with fresh authority. */
export const requiresNewResearchBrief = (run: Pick<DeepWaterResearchRunView, 'delivery'>): boolean =>
  run.delivery.state === 'blocked' && run.delivery.blockedReason === 'requester_identity_changed'

/** The one remedy a retryable block names, as its button. */
export const retryDeliveryLabel = (reason: DeepWaterDeliveryBlockedReason | null): string =>
  deepWaterText(reason === 'requester_identity_changed' ? 'delivery.retry' : 'delivery.retryImport')

// ── Progress (amendments-streaming S2) ───────────────────────────────────────

/**
 * The five phases a research moves through, in order, in Nessie's words.
 * DeepWater's own note says what is happening inside the phase ("Finished
 * chapter 3 of 8"), so these name the stage and never repeat it.
 */
const PROGRESS_PHASES: Record<DeepWaterProgressPhase, { key: string; step: number }> = {
  scoping: { key: 'progress.planning', step: 1 },
  gathering: { key: 'progress.readingSources', step: 2 },
  synthesising: { key: 'progress.summarising', step: 3 },
  verifying: { key: 'progress.checking', step: 4 },
  writing_report: { key: 'progress.writingReport', step: 5 },
}

const PROGRESS_STEP_COUNT = Object.keys(PROGRESS_PHASES).length

/** "Step 2 of 5: Reading sources". */
export const progressHeadline = (phase: DeepWaterProgressPhase): string => {
  const { key, step } = PROGRESS_PHASES[phase]
  return deepWaterText('progress.step', { step, total: PROGRESS_STEP_COUNT, phase: deepWaterText(key) })
}

export const sourcesFoundLabel = (count: number | null): string | null =>
  count === null ? null : deepWaterText('sources.found', { count })

// ── Settings (contract §3) ───────────────────────────────────────────────────

export const DEPTH_OPTIONS = ['light', 'standard', 'deep', 'heavy'] as const
export const CHAPTER_DEPTH_OPTIONS = ['brief', 'standard', 'detailed', 'exhaustive'] as const
export const SEARCH_QUALITY_OPTIONS = ['standard', 'premium'] as const
export const RECENCY_OPTIONS = ['any', 'day', 'week', 'month', 'year'] as const
export const WRITING_STYLE_OPTIONS = [
  'standard', 'scientific', 'literary', 'newsweekly', 'plain', 'narrative', 'explanatory', 'executive',
] as const

export const SETTING_LABEL = {
  chapterDepth: 'Report detail',
  reportLength: 'Report composition',
  depth: 'How thorough',
  languages: 'Source languages',
  outputLanguage: 'Report language',
  recency: 'Sources from',
  searchQuality: 'Source search',
  writingStyle: 'Writing style',
} as const

export const depthLabel = (value: string): string =>
  ['light', 'standard', 'deep', 'heavy'].includes(value) ? deepWaterText(`settings.depthOptions.${value}.label`) : value

const settingKey = (key: DeepWaterBriefSettingKey): string => `settings.${key}`
export const settingLabel = (key: DeepWaterBriefSettingKey): string => deepWaterText(settingKey(key))
export const depthOptionLabel = (value: string): string => deepWaterText(`settings.depthOptions.${value}.label`)
export const depthOptionDescription = (value: string): string => deepWaterText(`settings.depthOptions.${value}.description`)
export const chapterDepthOptionLabel = (value: string): string => deepWaterText(`settings.chapterDepthOptions.${value}`)
export const searchQualityOptionLabel = (value: string): string => deepWaterText(`settings.searchQualityOptions.${value}`)
export const recencyOptionLabel = (value: string): string => deepWaterText(`settings.recencyOptions.${value}`)
export const writingStyleOptionLabel = (value: string): string => deepWaterText(`settings.writingStyleOptions.${value}`)
export const suggestedDepthLabel = (value: string): string => deepWaterText(`settings.depthOptions.${value}.label`)

const languageNames = new Map<string, Intl.DisplayNames | null>()

/** A language's English name ("Czech") from its ISO 639-1 code; the code where the runtime has none. */
export const languageName = (code: string, locale = 'en-GB'): string => {
  if (!languageNames.has(locale)) {
    try {
      languageNames.set(locale, new Intl.DisplayNames([locale], { type: 'language' }))
    } catch {
      languageNames.set(locale, null)
    }
  }
  return languageNames.get(locale)?.of(code) ?? code
}

export const sourceLanguagesLabel = (codes: readonly string[], locale = 'en-GB'): string =>
  codes.length === 0 ? deepWaterText('settings.anyLanguage') : codes.map((code) => languageName(code, locale)).join(', ')

export const complexityLabel = (value: DeepWaterBriefAnalysis['complexity']): string =>
  deepWaterText(`settings.complexity.${value}`)

// ── Readiness (nessie.md §7.1) ───────────────────────────────────────────────

export type ReadinessCopy = {
  /** What the dialog says, in full. */
  message: string
  /** The composer button's tooltip clause: why it opens this screen, not a brief. */
  reason: string
  title: string
}

/**
 * `viewerIsOrganizationAdmin`: owners and admins may turn DeepWater on, off or
 * update it. Both see the management remedy; other members see who can act.
 */
export const readinessCopy = (
  state: Exclude<DeepWaterResearchReadinessState, 'ready'>,
  viewerIsOrganizationAdmin: boolean,
): ReadinessCopy => {
  switch (state) {
    case 'team_off':
      return {
        message: viewerIsOrganizationAdmin
          ? deepWaterText('status.readiness.teamOffOwner')
          : deepWaterText('status.readiness.teamOffMember'),
        reason: deepWaterText('status.readiness.teamOffReason'),
        title: deepWaterText('status.readiness.teamOffTitle'),
      }
    case 'contract_outdated':
      return {
        message: viewerIsOrganizationAdmin
          ? deepWaterText('status.readiness.updateOwner')
          : deepWaterText('status.readiness.updateMember'),
        reason: deepWaterText('status.readiness.updateReason'),
        title: deepWaterText('status.readiness.updateTitle'),
      }
    case 'account_not_linked':
      return {
        message: deepWaterText('status.readiness.accountNotLinkedMessage'),
        reason: deepWaterText('status.readiness.accountNotLinkedReason'),
        title: deepWaterText('status.readiness.accountNotLinkedTitle'),
      }
    case 'unavailable':
      return {
        message: deepWaterText('status.readiness.unavailableMessage'),
        reason: deepWaterText('status.readiness.unavailableReason'),
        title: deepWaterText('status.readiness.unavailableTitle'),
      }
    default: {
      // The verdict is read through its schema (`useDeepWaterReadiness`), so a
      // state without words here is a contract this admin was built without.
      const unworded: never = state
      throw new Error(`[deep-water] research readiness "${String(unworded)}" has no words`)
    }
  }
}

/** What a doorway says when the verdict could not be read: never a guess at why. */
export const READINESS_UNREAD_COPY = {
  message: deepWaterText('status.readiness.unreadMessage'),
  title: deepWaterText('status.readiness.unreadTitle'),
} as const

/**
 * The composer button always shows; its label says why it would not open a
 * brief. Null while the verdict is still loading, or when it could not be
 * read: no reason is claimed, and the dialog it opens says what happened.
 */
export const researchButtonTitle = (
  state: DeepWaterResearchReadinessState | null,
  viewerIsOrganizationAdmin: boolean,
): string =>
  state === null || state === 'ready'
    ? deepWaterText('status.buttonTitle')
    : deepWaterText('status.buttonTitleReason', { reason: readinessCopy(state, viewerIsOrganizationAdmin).reason })

// ── Time ─────────────────────────────────────────────────────────────────────

/** "12s", "1:05", "1:02:03" — how long the planner has been replying. */
export const formatElapsed = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  if (minutes > 0) return `${minutes}:${String(seconds).padStart(2, '0')}`
  return `${seconds}s`
}

export const formatResearchDate = (value: string, locale = 'en-GB'): string =>
  new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
  }).format(new Date(value))

/**
 * A suggested answer tapped as a reply. It names the question it answers, so
 * the planner is never left guessing which of its questions a short answer
 * belongs to.
 */
export const openQuestionReply = (question: string, answer: string): string =>
  `${question.trim()}\n${answer.trim()}`
