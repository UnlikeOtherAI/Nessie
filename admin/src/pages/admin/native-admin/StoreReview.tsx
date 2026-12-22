import { useTranslation } from 'react-i18next'
import { useAgentStoreReviewQueue } from '../../../facades/agent-store/review-hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useStoreDates } from '../../../components/features/agent-store/agent-store-dates'
import { agentStoreSubmissionHref } from '../../../components/features/agent-store/agent-store-view'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'

const statuses = ['waiting', 'decided'] as const

export default function StoreReview({ publish }: AdminPublisher) {
  const { t } = useTranslation('agentStore')
  const open = useOpenRoute()
  const dates = useStoreDates()
  const [status, select] = useTabParam('status', statuses, 'waiting')
  const waiting = useAgentStoreReviewQueue('waiting', true)
  const decided = useAgentStoreReviewQueue('decided', status === 'decided')
  const query = status === 'waiting' ? waiting : decided
  const { state } = useAdminList()
  const count = waiting.data?.waiting
  const items: AdminItem[] = [{ id: 'status', kind: 'tabs', label: t('review.statusLabel'), selected: status,
    choices: [
      { id: 'waiting', label: t('review.waiting') + (count ? ' (' + count + ')' : ''), run: () => select('waiting') },
      { id: 'decided', label: t('review.decided'), run: () => select('decided') },
    ] }]
  const pending = state(query, t('review.loadError'))
  if (pending) items.push(...pending)
  else if (!query.data?.submissions.length) items.push({
    id: 'empty', kind: 'empty', label: t(status === 'waiting' ? 'review.empty' : 'review.emptyDecided'),
  })
  else {
    const decisions = {
      approve: t('review.decisionApprove'), reject: t('review.decisionReject'), request_changes: t('review.decisionChanges'),
    }
    for (const row of query.data.submissions) {
      const publisher = [row.role, row.organizationName, row.publisherName].filter(Boolean).join(' · ')
      const info = [dates.relative(row.submittedAt), t('review.columnVersion') + ' ' + row.number,
        status === 'waiting' ? t('review.columnKept') + ' ' + (row.keptFindings || '—')
          : row.decision && decisions[row.decision]].filter(Boolean).join(' · ')
      items.push({ kind: 'row', id: row.versionId, label: row.name, detail: publisher + '\n' + info, avatar: true,
        run: () => void open(agentStoreSubmissionHref(row.versionId)) })
    }
    if (query.data.total > query.data.submissions.length) items.push({
      id: 'truncated', kind: 'notice', label: t('store.truncated', { shown: query.data.submissions.length }),
    })
  }
  return <AdminContent title={t('review.title')} items={items} publish={publish} />
}
