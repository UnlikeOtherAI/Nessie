import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Pill, type PillTone } from '../../primitives/Pill'
import type {
  Confidence, IdentityRefusal, RepositoryHost, ReviewPartKind, ReviewState, Severity, TicketProgress,
} from '../../../lib/deep-test-model'
import type { FindingGroup } from '../../../lib/deep-test-triage'

const SEVERITY_TONE: Record<Severity, PillTone> = {
  critical: 'danger', high: 'warning', low: 'muted', medium: 'info',
}

const TICKET_TONE: Record<TicketProgress, PillTone> = {
  doing: 'info', fixed: 'accent', todo: 'muted', verified: 'success',
}

const REVIEW_TONE: Record<ReviewState, PillTone> = {
  failed: 'danger', finished: 'success', preparing: 'info', running: 'info', stopped: 'muted', stuck: 'warning',
}

const TRACK_TONE: Record<ReviewPartKind, PillTone> = {
  security: 'info', decepticon: 'danger', architecture: 'success',
}

/**
 * DeepTest's own words, and the dates and numbers beside them, in the
 * reader's language. One place, so a severity is the same colour and a date
 * the same shape on every DeepTest screen.
 */
export const useDeepTestWords = () => {
  const { i18n, t } = useTranslation('deepTest')
  return useMemo(() => {
    const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' })
    const dayTime = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
    const count = new Intl.NumberFormat(i18n.language)
    const groupName = ({ by, sample }: FindingGroup): string => ({
      area: sample.area ?? t('triage.noArea'), review: t('triage.by.review'),
      rule: sample.rule?.title ?? t('triage.noRule'), severity: t(`severity.${sample.severity}`),
    }[by])
    const withTrack = (group: FindingGroup): string => group.sample.track
      ? t('triage.trackGroup', { group: groupName(group), track: t(`tracks.${group.sample.track}.label`) }) : groupName(group)
    return {
      confidence: (value: Confidence): string => t(`confidence.${value}`),
      date: (value: string): string => day.format(new Date(value)),
      dateTime: (value: string): string => dayTime.format(new Date(value)),
      /** The epic an import makes for a group, as the board will name it. */
      epic: (group: FindingGroup): string => (group.by === 'review'
        ? t('import.reviewEpic', { track: group.sample.track ? t(`tracks.${group.sample.track}.label`) : t('title') })
        : withTrack(group)).slice(0, 200),
      /** What a group of findings is called; with its track where a page shows several. */
      group: (group: FindingGroup, tracks = false): string => tracks ? withTrack(group) : groupName(group),
      host: (value: RepositoryHost): string => t(`host.${value}`),
      number: (value: number): string => count.format(value),
      refusal: (value: IdentityRefusal): string => t(`steps.identity.refused.${value}`),
      reviewState: (value: ReviewState, paused = false): { label: string; tone: PillTone } =>
        ({ label: t(`reviewState.${paused ? 'paused' : value}`), tone: paused ? 'warning' : REVIEW_TONE[value] }),
      severity: (value: Severity): { label: string; tone: PillTone } =>
        ({ label: t(`severity.${value}`), tone: SEVERITY_TONE[value] }),
      ticket: (value: TicketProgress): { label: string; tone: PillTone } =>
        ({ label: t(`ticket.${value}`), tone: TICKET_TONE[value] }),
      track: (value: ReviewPartKind): { label: string; tone: PillTone } =>
        ({ label: t(`tracks.${value}.label`), tone: TRACK_TONE[value] }),
    }
  }, [i18n.language, t])
}

export type DeepTestWords = ReturnType<typeof useDeepTestWords>

/** How bad a finding is, as the one chip every DeepTest table and page draws. */
export const SeverityPill = ({ severity }: { severity: Severity }) => {
  const word = useDeepTestWords().severity(severity)
  return <Pill data-testid={`deep-test-severity-${severity}`} height="control" tone={word.tone} uppercase={false}>{word.label}</Pill>
}

/** How many there are at each severity, worst first; nothing where there are none. */
export const SeverityCounts = ({ counts }: { counts: ReadonlyArray<{ count: number; severity: Severity }> }) => {
  const { t } = useTranslation('deepTest')
  const words = useDeepTestWords()
  return (
    <span className="flex flex-wrap gap-1.5">
      {counts.filter(({ count }) => count > 0).map(({ count, severity }) => {
        const word = words.severity(severity)
        return (
          <Pill height="control" key={severity} tone={word.tone} uppercase={false}>
            {t('projects.openCount', { count, severity: word.label })}
          </Pill>
        )
      })}
    </span>
  )
}

/** Where a finding's ticket stands. */
export const TicketPill = ({ progress }: { progress: TicketProgress }) => {
  const word = useDeepTestWords().ticket(progress)
  return <Pill height="control" tone={word.tone} uppercase={false}>{word.label}</Pill>
}

export const ReviewStatePill = ({ paused, state }: { paused?: boolean; state: ReviewState }) => {
  const word = useDeepTestWords().reviewState(state, paused)
  return <Pill data-testid={`deep-test-review-${paused ? 'paused' : state}`} height="control" tone={word.tone} uppercase={false}>{word.label}</Pill>
}

export const TrackPill = ({ track }: { track: ReviewPartKind }) => {
  const word = useDeepTestWords().track(track)
  return <Pill data-testid={`deep-test-track-${track}`} height="control" tone={word.tone} uppercase={false}>{word.label}</Pill>
}
