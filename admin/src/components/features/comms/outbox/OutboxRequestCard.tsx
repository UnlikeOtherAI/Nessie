import { ApiClientError } from '@nessie/client-core'
import { outboxRequestPath, readOutboxRequestRef } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useOutboxRequest } from '../../../../facades/comms/outbox'
import { Icon } from '../../../primitives/icons'
import { SkeletonBlock } from '../../../primitives/Skeleton'
import { ChatCardShell } from '../../../shared/ChatCardShell'

/**
 * The card a request gets in the conversation it came from
 * (docs/standards/clients-outbox.md → "Doorways"): a message carrying
 * `metadata.outboxRequestRef`, written by the server only, rendered from the
 * viewer's own read of the request right now — so its counts follow the
 * review, and someone who cannot see its messages is told so. It navigates;
 * nothing on it is pressed.
 */
export const OutboxRequestCard = ({ metadata }: { metadata: Record<string, unknown> | undefined }) => {
  const requestId = readOutboxRequestRef(metadata)
  return requestId ? <ResolvedOutboxRequestCard requestId={requestId} /> : null
}

const ResolvedOutboxRequestCard = ({ requestId }: { requestId: string }) => {
  const { t } = useTranslation('commsOutbox')
  const query = useOutboxRequest(requestId)
  if (query.isPending) {
    return (
      <ChatCardShell testId="outbox-request-card">
        <div className="flex flex-col gap-2"><SkeletonBlock className="h-3 w-40" /><SkeletonBlock className="h-3 w-56" /></div>
      </ChatCardShell>
    )
  }
  if (!query.data) {
    const missing = query.error instanceof ApiClientError && query.error.status === 404
    return (
      <ChatCardShell testId="outbox-request-card">
        <p className="text-xs text-[color:var(--tx3)]">{missing ? t('card.withheld') : t('card.failed')}</p>
      </ChatCardShell>
    )
  }
  const request = query.data
  const { counts } = request
  const prepared = Object.values(counts).reduce((sum, count) => sum + count, 0)
  const lines = [
    counts.to_review > 0 ? t('card.toReview', { count: counts.to_review }) : null,
    counts.scheduled > 0 ? t('card.scheduled', { count: counts.scheduled }) : null,
    counts.with_agent > 0 ? t('card.withAgent', { count: counts.with_agent }) : null,
    counts.sent > 0 ? t('card.sent', { count: counts.sent }) : null,
    counts.skipped > 0 ? t('card.skipped', { count: counts.skipped }) : null,
  ].filter((line): line is string => line !== null)
  return (
    <ChatCardShell testId="outbox-request-card">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[color:var(--overlay)] text-[color:var(--tx2)]">
          <Icon name="message" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-[color:var(--tx)]">
            {t('card.title', { count: prepared, title: request.title })}
          </div>
          <div className="mt-0.5 text-xs text-[color:var(--tx3)]">
            {lines.length > 0 ? lines.join(' · ') : t('card.nothingYet')}
          </div>
          <Link className="admin-button admin-button-secondary admin-button-compact mt-2 inline-flex"
            to={outboxRequestPath(request.id)}>
            {counts.to_review > 0 ? t('card.review') : t('card.open')}
          </Link>
        </div>
      </div>
    </ChatCardShell>
  )
}
