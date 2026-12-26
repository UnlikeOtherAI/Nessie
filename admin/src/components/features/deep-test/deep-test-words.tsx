import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Pill, type PillTone } from '../../primitives/Pill'
import type {
  Confidence, IdentityRefusal, RepositoryHost, ReviewPartKind, ReviewState, Severity, TicketProgress,
} from '../../../lib/deep-test-model'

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
    return {
      confidence: (value: Confidence): string => t(`confidence.${value}`),
      date: (value: string): string => day.format(new Date(value)),
      dateTime: (value: string): string => dayTime.format(new Date(value)),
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
