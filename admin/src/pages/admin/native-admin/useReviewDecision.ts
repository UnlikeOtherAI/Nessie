import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_STORE_LIMITS, type AgentStoreReviewDecision, type AgentStoreSubmissionDetail } from '@nessie/schemas'
import { useDecideAgentStoreSubmission } from '../../../facades/agent-store/review-hooks'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { userDisplayLabel } from '../../../lib/user-display-label'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { agentStoreErrorMessage } from '../../../components/features/agent-store/agent-store-errors'
import { AGENT_STORE_REVIEW_PATH } from '../../../components/features/agent-store/agent-store-view'

export function useReviewDecision(data: AgentStoreSubmissionDetail, read: boolean) {
  const { t } = useTranslation('agentStore')
  const open = useOpenRoute()
  const { pushToast } = useToasts()
  const decide = useDecideAgentStoreSubmission(data.versionId)
  const [asking, setAsking] = useState<'reject' | 'request_changes'>()
  const [required, setRequired] = useState(false)
  const items: AdminItem[] = []
  let sheet: AdminSheet | undefined
  if (data.status !== 'in_review') return { items, sheet }
  const busy = decide.isPending
  const ask = (next?: typeof asking) => {
    if (busy) return
    decide.reset()
    setRequired(false)
    setAsking(next)
  }
  const send = (decision: AgentStoreReviewDecision, note: string | null) => {
    if (busy || (decision === 'approve' && !read)) return
    if (decision !== 'approve' && !note) return setRequired(true)
    setRequired(false)
    decide.mutate({ decision, note }, { onSuccess: () => {
      const name = data.listing.name
      const body = decision === 'approve' ? t('review.approvedToast', { name })
        : decision === 'reject' ? t('review.rejectedToast', { name }) : t('review.changesToast', { name })
      pushToast({ title: name, body })
      void open(AGENT_STORE_REVIEW_PATH, { replace: true })
    } })
  }
  if (!read) items.push({ id: 'approval', kind: 'notice', label: t('review.approveHelp') })
  items.push(
    { id: 'approve', kind: 'button', primary: true, disabled: !read || busy,
      label: t(busy && !asking ? 'review.approving' : 'review.approve'), run: () => send('approve', null) },
    { id: 'changes', kind: 'button', disabled: busy, label: t('review.askChanges'), run: () => ask('request_changes') },
    { id: 'reject', kind: 'button', disabled: busy, danger: true, label: t('review.reject'), run: () => ask('reject') },
  )
  if (asking) {
    const reject = asking === 'reject'
    const close = () => ask()
    sheet = { title: t(reject ? 'review.reject' : 'review.askChanges'), close, items: [
      { id: 'note', kind: 'area', label: t(reject ? 'review.reason' : 'review.note'), value: '', form: 'decision',
        detail: t('review.noteHelp', { person: userDisplayLabel(data.publisherName) }), required: true,
        limit: AGENT_STORE_LIMITS.noteChars, disabled: busy, error: required ? t('publish.required') : undefined },
      { id: 'send', kind: 'submit', form: 'decision', label: t(busy ? 'review.sending' : 'review.send'),
        primary: true, danger: reject, disabled: busy, run: values => send(asking, values.note?.trim() ?? '') },
      { id: 'cancel', kind: 'button', label: t('install.cancel'), disabled: busy, run: close },
    ] }
  }
  if (decide.isError) (sheet?.items ?? items).unshift({ id: 'error', kind: 'notice', tone: 'danger',
    label: agentStoreErrorMessage(decide.error, t, t('review.decisionError')) })
  return { items, sheet }
}
