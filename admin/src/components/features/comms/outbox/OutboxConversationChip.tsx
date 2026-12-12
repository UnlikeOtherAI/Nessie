import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useOutboxItems } from '../../../../facades/comms/outbox'
import { commsReadAccessDenied } from '../../../../facades/comms/refresh'
import { Icon } from '../../../primitives/icons'
import { outboxItemPath } from '../../../../facades/comms/outbox-model'

/**
 * "Sent from the Outbox — why" under a conversation's header, when a message
 * in it was prepared by an agent and sent from the Outbox: the link opens that
 * message with the agent's reason and evidence. Nothing is drawn otherwise,
 * and nothing for a reader who may not read the Outbox item.
 */
export const OutboxConversationChip = ({ conversationId }: { conversationId: string }) => {
  const { t } = useTranslation('commsOutbox')
  const items = useOutboxItems({ conversationId })
  const sent = items.data?.items[0]
  if (commsReadAccessDenied(items) || !sent?.requestTitle || sent.sent?.conversationId !== conversationId) return null
  return (
    <p className="flex min-w-0 items-center gap-1.5 pb-2 text-xs text-[color:var(--tx3)]">
      <Icon name="message" size="xs" />
      <span className="min-w-0 truncate">{t('doorway.sentFrom', { request: sent.requestTitle })}</span>
      <Link className="shrink-0 text-[color:var(--lnk)] hover:underline" to={outboxItemPath(sent.id, { view: 'sent' })}>
        {t('doorway.why')}
      </Link>
    </p>
  )
}
