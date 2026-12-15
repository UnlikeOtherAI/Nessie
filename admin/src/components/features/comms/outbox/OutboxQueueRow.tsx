import { OUTBOX_BOUNCE_REASONS } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Icon } from '../../../primitives/icons'
import { CommsProviderMark } from '../../../shared/CommsProviderMark'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { fullDateLabel, queueDateLabel } from '../inbox-format'
import { messageEdited, outboxRecipientPerson, outboxViewOf, type OutboxItem } from '../../../../facades/comms/outbox-model'
import { commsEmailPlainText } from '../comms-email-body'

/**
 * One Outbox row, drawn as an Inbox row so the two read as one product: who
 * it goes to with the channel's badge and when the agent prepared it; the
 * subject, or the first words of a text; then which request it answers and
 * the one fact a reviewer needs before opening it — that they changed it, or
 * that the agent rewrote it after their note.
 */
export const OutboxQueueRow = ({ item, now, requestTitle, selected, showStatus, to }: {
  item: OutboxItem
  now: number
  /** Drawn only where the list holds more than one request. */
  requestTitle?: string
  selected: boolean
  showStatus?: boolean
  to: string
}) => {
  const { t, i18n } = useTranslation('commsOutbox')
  const { t: comms } = useTranslation('comms')
  const title = item.recipient.business ?? item.recipient.name
  // The person goes before the subject only where the title names their business.
  const person = item.recipient.business ? outboxRecipientPerson(item.recipient) : null
  const preview = item.message.subject?.trim() || commsEmailPlainText(item.message.body)
  const edited = item.status === 'to_review' && messageEdited(item)
  const rewritten = item.status === 'to_review' && item.rewritten
  const failed = item.status === 'to_review' && Boolean(item.failure)
  const bounce = item.status === 'sent'
    ? OUTBOX_BOUNCE_REASONS.find(reason => reason === item.deliveryReport) : undefined
  // A scheduled row says when it goes; every other row when the agent prepared it.
  const when = item.status === 'scheduled' && item.scheduled ? item.scheduled.at : item.preparedAt
  return (
    <Link
      aria-current={selected ? 'page' : undefined}
      className="comms-queue-row flex gap-3 border-b border-[color:var(--sep)] px-3 py-2"
      to={to}
    >
      <span className="relative mt-0.5 h-9 w-9 shrink-0">
        <CustomerIdentityTile name={title} seed={item.recipient.seed} size={36} />
        <span className="comms-provider-badge" title={comms(`providers.${item.channel}`)}>
          <CommsProviderMark provider={item.channel} size={9} />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2 leading-5">
          <span className="comms-queue-row-name min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--tx)]">
            {title}
          </span>
          <time
            className="shrink-0 text-xs text-[color:var(--tx3)]"
            dateTime={when}
            title={fullDateLabel(when, i18n.language)}
          >
            {item.status === 'scheduled' ? <Icon name="clock" size="xs" /> : null}
            {queueDateLabel(when, i18n.language, new Date(now))}
          </time>
        </span>
        <span className="block min-w-0 truncate text-[13px] leading-[18px] text-[color:var(--tx2)]">
          {person ? `${person} · ${preview}` : preview}
        </span>
        {requestTitle || edited || rewritten || failed || bounce || showStatus ? (
          <span className="mt-1 flex h-[18px] min-w-0 items-center gap-2">
            {requestTitle ? <span className="comms-topic-pill min-w-0 truncate">{requestTitle}</span> : null}
            {showStatus && <span className="shrink-0 text-xs text-[color:var(--tx3)]">
              {item.status === 'sending' ? t('notice.sending') : t(`views.${outboxViewOf(item)}`)}
            </span>}
            {bounce ? (
              <span className="ml-auto min-w-0 truncate text-xs text-[color:var(--danger-text)]">{t(`tracking.${bounce}`)}</span>
            ) : failed ? (
              <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-[color:var(--danger-text)]">
                <Icon name="circleAlert" size="xs" />{t('row.notSent')}
              </span>
            ) : rewritten ? (
              <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-[color:var(--info-text)]">
                <Icon name="redo" size="xs" />{t('row.rewritten')}
              </span>
            ) : edited ? (
              <span className="ml-auto flex shrink-0 items-center gap-1 text-xs text-[color:var(--tx3)]">
                <Icon name="pencil" size="xs" />{t('row.edited')}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </Link>
  )
}
