import { useTranslation } from 'react-i18next'
import type { CommsConversationDetail } from '@nessie/schemas'
import { Notice } from '../../primitives/Notice'
import { customerName } from './provider-names'
import { describeReplyWindow } from './reply-window'

type Stream = CommsConversationDetail['conversation']['streams'][number]

/**
 * How long a Facebook or Instagram stream may still be answered, on the line
 * under the reply card's sender. Email has no window and draws nothing.
 */
export const CommsReplyWindowLine = ({ now, stream }: { now: Date; stream: Stream }) => {
  const { t, i18n } = useTranslation('comms')
  const line = describeReplyWindow(stream.replyWindow, now, { locale: i18n.language })
  if (line.kind === 'none' || line.kind === 'closed') return null
  const personOnly = line.extended ? ` · ${t('window.personOnly')}` : ''
  if (line.kind === 'closing') {
    return (
      <p className="mb-2 text-xs font-semibold text-[color:var(--warning-text)]" data-testid="reply-window" title={line.title}>
        {t('window.within', { count: line.minutes })}{personOnly}
      </p>
    )
  }
  const by = line.day === 'today'
    ? t('window.byToday', { time: line.time })
    : line.day === 'tomorrow'
      ? t('window.byTomorrow', { time: line.time })
      : line.day === 'weekday'
        ? t('window.byWeekday', { day: line.weekday, time: line.time })
        : t('window.byDate', { date: line.date, time: line.time })
  return (
    <p className="mb-2 text-xs text-[color:var(--tx3)]" data-testid="reply-window">
      <span title={line.title}>{by}</span>{personOnly}
    </p>
  )
}

/** Meta's window has passed for every stream a reply could go to: only a note is possible. */
export const CommsWindowClosedNotice = ({ extendedWindow, stream }: { extendedWindow: boolean; stream: Stream }) => {
  const { t } = useTranslation('comms')
  return (
    <Notice className="mb-2" data-testid="reply-window-closed" size="sm" tone="neutral">
      {t(extendedWindow ? 'composer.windowClosedExtended' : 'composer.windowClosed', {
        customer: customerName(t, stream.provider, stream.customerDisplayName),
      })}
    </Notice>
  )
}
