import type { TFunction } from 'i18next'
import {
  DEV_STAGE_REASONS,
  type DevAdmissionReason,
  type DevPullRequest,
  type DevSessionState,
  type DevWorkSession,
  type DevWorkStage,
} from '@nessie/schemas'

import { useTranslation } from 'react-i18next'
import { formatLocalWake } from '../../../../lib/local-datetime'
import { Pill, type PillTone } from '../../../primitives/Pill'

// What Dev's states are called and coloured, in one place, so the Work list,
// a ticket's page, the menu and the Machines page cannot say them two ways.

const STAGE_TONE: Record<DevWorkStage, PillTone> = {
  waiting: 'muted',
  working: 'info',
  needs_you: 'warning',
  review: 'accent',
  merge_checks: 'accent',
  paused: 'muted',
  blocked: 'danger',
  done: 'success',
}

const SESSION_TONE: Record<DevSessionState, PillTone> = {
  starting: 'info',
  working: 'info',
  waiting: 'warning',
  idle: 'muted',
  paused: 'muted',
  failed: 'danger',
  closed: 'muted',
  unknown: 'outline',
}

/** Every reason the server gives a stage has words; a code from a newer server says nothing. */
const STAGE_REASONS: ReadonlySet<string> = new Set(DEV_STAGE_REASONS)

export const stageReasonText = (reason: string | null, t: TFunction<'dev'>): string | null =>
  reason && STAGE_REASONS.has(reason) ? t(`stageReason.${reason}`) : null

export const admissionReasonText = (reason: DevAdmissionReason, t: TFunction<'dev'>): string =>
  t(`admission.${reason}`)

/** When a machine's answer next changes, short enough for a table cell: "Mon 20:00". */
const changeTime = (at: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(at))

/** Why a machine cannot take a use now and until when; `open` when it can. */
export const availabilityText = (
  now: { available?: boolean; eligible?: boolean; reason: DevAdmissionReason | null; changesAt: string | null },
  open: string, t: TFunction<'dev'>, locale: string,
): string => {
  if (now.available ?? now.eligible) return open
  return [
    now.reason ? admissionReasonText(now.reason, t) : t('placement.notFree'),
    now.changesAt ? t('placement.until', { time: changeTime(now.changesAt, locale) }) : null,
  ].filter(Boolean).join(' · ')
}

export const DevStagePill = ({ stage, t }: { stage: DevWorkStage; t: TFunction<'dev'> }) => (
  <Pill data-testid={`dev-stage-${stage}`} size="sm" tone={STAGE_TONE[stage]}>{t(`workStage.${stage}`)}</Pill>
)

/** A session's state, or what it waits on a person for when it waits. */
export const DevSessionStatePill = ({ session, t }: { session: DevWorkSession; t: TFunction<'dev'> }) => {
  const { i18n } = useTranslation('dev')
  const state = session.organize
  const archived = state?.archived ?? Boolean(state?.archivedAt)
  const settled = state?.settled ?? Boolean(state?.settledAt)
  const shelf = session.waiting || session.state === 'failed' ? null : archived ? 'archived' : settled ? 'settled' : null
  const until = state?.snoozedUntil && Date.parse(state.snoozedUntil) > Date.now() ? state.snoozedUntil : null
  return <span className="inline-grid justify-items-start gap-0.5">
    <Pill size="sm" tone={shelf ? 'muted' : SESSION_TONE[session.state]}>
      {shelf ? t(`t3Organize.${shelf}`) : session.waiting
        ? t(`sessionWaiting.${session.waiting.kind}`) : t(`sessionState.${session.state}`)}
    </Pill>
    {until && !archived ? <span className="text-xs text-[color:var(--tx3)]">
      {t('t3Organize.until', { when: formatLocalWake(until, i18n.resolvedLanguage ?? i18n.language) })}</span> : null}
  </span>
}

export const pullRequestText = (pull: DevPullRequest, t: TFunction<'dev'>): string => {
  if (pull.state !== 'open') return t(`pull.${pull.state}`)
  return pull.checks ? t(`pull.checks.${pull.checks}`) : t('pull.open')
}

/** A ticket's own key, or nothing where the team's tickets have no keys and the server sent its id. */
export const ticketKey = (ticket: { key: string; taskId: string }): string | null =>
  ticket.key === ticket.taskId ? null : ticket.key

/** The machines a ticket's sessions run on, each named once. */
export const sessionMachines = (sessions: readonly DevWorkSession[]): string[] =>
  [...new Set(sessions.flatMap(session => session.machine ? [session.machine.label] : []))]
