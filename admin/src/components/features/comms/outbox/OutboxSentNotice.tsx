import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Notice } from '../../../primitives/Notice'
import type { OutboxJustSent } from './outbox-model'

/** The same confirmed receipt follows Send into the next reader or the empty queue. */
export const OutboxSentNotice = ({ receipt, next }: { receipt: OutboxJustSent; next?: string }) => {
  const { t } = useTranslation('commsOutbox')
  return <Notice role="status" size="sm" tone="success">
    {t('notice.justSent', { name: receipt.name })}{' '}
    {receipt.conversationHref ? <Link className="font-semibold underline" to={receipt.conversationHref}>
      {t('notice.openConversation')}
    </Link> : null}
    {next ? <> {t('notice.next', { next })}</> : null}
  </Notice>
}
