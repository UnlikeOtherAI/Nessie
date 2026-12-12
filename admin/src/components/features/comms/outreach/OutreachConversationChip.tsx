import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useOutreachBatches } from '../../../../facades/comms/outreach'
import { Icon } from '../../../primitives/icons'
import { outreachBatchPath } from '../../../../facades/comms/outreach-paths'

/**
 * "Sent in: Saturday closure" under a conversation's header, when a batch
 * opened or carried a message in it: the reply a person is reading answers
 * that batch, and the link opens its report. Nothing is drawn otherwise.
 */
export const OutreachConversationChip = ({ conversationId }: { conversationId: string }) => {
  const { t } = useTranslation('commsOutreach')
  const batches = useOutreachBatches({ conversationId })
  const latest = batches.data?.pages[0]?.rows[0]
  if (!latest) return null
  return (
    <p className="flex min-w-0 items-center gap-1.5 pb-2 text-xs text-[color:var(--tx3)]">
      <Icon name="announcements" size="xs" />
      <span className="shrink-0">{t('doorways.sentIn')}</span>
      <Link className="min-w-0 truncate text-[color:var(--lnk)] hover:underline" to={outreachBatchPath(latest.id)}>
        {latest.name}
      </Link>
    </p>
  )
}
