import { useTranslation } from 'react-i18next'
import { ReviewQueue } from '../../components/features/agent-store/review/ReviewQueue'
import { TabBar } from '../../components/primitives/TabBar'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsSuperAdmin } from '../../components/shared/SuperAdminGate'
import { useAgentStoreReviewQueue } from '../../facades/agent-store/review-hooks'
import { useTabParam } from '../../navigation/useTabParam'

const STATUSES = ['waiting', 'decided'] as const

/**
 * `/admin/advanced/agent-store-review` — the public submissions waiting for a
 * super-admin, and the decisions already made
 * (docs/plans/2026-10-05-agent-store/04-ui.md §5). The server refuses every
 * read here for anybody else; the screen says who can, rather than showing an
 * empty queue that looks like "nothing to do".
 */
export const AgentStoreReviewPage = () => {
  const { t } = useTranslation('agentStore')
  const isSuperAdmin = useIsSuperAdmin()
  const [status, selectStatus] = useTabParam('status', STATUSES, 'waiting')
  // The strip's count is the queue's own, read once for both tabs.
  const waiting = useAgentStoreReviewQueue('waiting', isSuperAdmin)

  return (
    <div className="flex h-full flex-col" data-testid="agent-store-review-page">
      <ScreenHeader
        tabs={isSuperAdmin ? (
          <TabBar
            ariaLabel={t('review.statusLabel')}
            items={[
              {
                ...(waiting.data && waiting.data.waiting > 0 ? { count: waiting.data.waiting } : {}),
                label: t('review.waiting'),
                value: 'waiting',
              },
              { label: t('review.decided'), value: 'decided' },
            ]}
            onChange={selectStatus}
            value={status}
          />
        ) : undefined}
        title={t('review.title')}
      />
      <PageBody>
        {isSuperAdmin ? (
          <ReviewQueue status={status} />
        ) : (
          <p className="py-10 text-center text-sm text-[color:var(--tx3)]" data-testid="review-not-reviewer">
            {t('review.notReviewer')}
          </p>
        )}
      </PageBody>
    </div>
  )
}
