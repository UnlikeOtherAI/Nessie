import { z } from 'zod'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useOutboxItems } from '../../../../facades/comms/outbox'
import { Icon } from '../../../primitives/icons'
import { outboxItemPath, outboxPath } from './outbox-model'

const Ref = z.object({ requestId: z.string().uuid(), title: z.string(), count: z.number().int().nonnegative() })
export const readOutboxDoorway = (metadata: unknown) => {
  const value = metadata && typeof metadata === 'object' && 'clientsOutbox' in metadata ? metadata.clientsOutbox : null
  const parsed = Ref.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** The conversation gets one doorway for the request, rather than hundreds of approval cards. */
export const OutboxRequestDoorway = ({ metadata }: { metadata: unknown }) => {
  const { t } = useTranslation('commsOutbox')
  const request = readOutboxDoorway(metadata)
  if (!request) return null
  return (
    <div className="flex flex-col gap-2 py-2">
      <p className="text-sm text-[color:var(--tx)]">{t('doorways.prepared', { count: request.count,
        title: request.title })}</p>
      <Link className="admin-button admin-button-secondary w-fit" to={outboxPath({ view: 'to_review',
        request: request.requestId })}>
        {t('doorways.review')}
      </Link>
    </div>
  )
}

/** A reply's Inbox reader links back to the exact words and evidence its reviewer sent. */
export const OutboxConversationChip = ({ conversationId }: { conversationId: string }) => {
  const { t } = useTranslation('commsOutbox')
  const query = useOutboxItems({ conversationId })
  const item = query.data?.pages[0]?.items[0]
  if (!item) return null
  return (
    <p className="flex min-w-0 items-center gap-1.5 pb-2 text-xs text-[color:var(--tx3)]">
      <Icon name="mail" size="xs" />
      <Link className="text-[color:var(--lnk)] hover:underline" to={outboxItemPath(item.id, { view: 'sent' })}>
        {t('doorways.sentFrom')}
      </Link>
    </p>
  )
}
