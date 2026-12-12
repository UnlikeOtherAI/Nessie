import { useTranslation } from 'react-i18next'
import { OutreachBatchApprovalContextSchema, OutreachBatchPreviewSchema,
  type ApprovalRequestRecord } from '@nessie/schemas'

import { useResolveApproval } from '../../../../facades/approvals/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { FormActions, FormError } from '../../../shared/FormActions'
import { OutreachPreviewBlocks, OutreachReviewReading } from './OutreachPreviewBlocks'
import { useOutreachRefusal } from './outreach-errors'
import { outreachBatchPath } from '../../../../facades/comms/outreach-paths'
import { useOutreachReview } from './useOutreachReview'

/** The same review as the batch page, performed as the viewer before Send becomes available. */
export const OutreachApprovalCard = ({ approval, active, failed, onRetry }: {
  approval: ApprovalRequestRecord | undefined
  active: boolean
  failed: boolean
  onRetry: () => void
}) => {
  const { t } = useTranslation('commsOutreach')
  const context = OutreachBatchApprovalContextSchema.safeParse(approval?.context)
  const batchId = context.success ? context.data.batchId : null
  const review = useOutreachReview(active ? batchId : null)
  const resolve = useResolveApproval()
  const refusal = useOutreachRefusal()
  const open = useOpenRoute()
  const recorded = OutreachBatchPreviewSchema.safeParse(approval?.context?.['preview'])
  const fresh = active && review.state.phase === 'ready' && review.state.preview.batchId === batchId
    ? review.state : null
  const preview = active ? fresh?.preview : recorded.success ? recorded.data : null
  const ready = Boolean(fresh && fresh.preview.recipients > 0)
  const resolvedStatus = approval && ['approved', 'rejected', 'expired', 'cancelled'].includes(approval.status)
    ? approval.status : null
  const answer = (resolution: 'approved' | 'rejected') => {
    if (!approval || (resolution === 'approved' && !fresh)) return
    resolve.mutate({ id: approval.id, resolution,
      ...(resolution === 'approved' && fresh ? { outreachReview: { expectedRevision: fresh.revision } } : {}) },
    { onError: () => { if (resolution === 'approved') review.reread() } })
  }

  return (
    <section className="mt-2 grid gap-3" data-testid="outreach-approval-card">
      {!approval ? <p className="text-sm text-[color:var(--tx2)]" role={failed ? 'alert' : 'status'}>
        {t(failed ? 'review.failed' : 'review.starting')}
        {failed ? <button className="ml-1 underline" onClick={onRetry} type="button">{t('actions.retry')}</button> : null}
      </p> : null}
      {active ? <OutreachReviewReading onRetry={review.retry} state={review.state} /> : null}
      {!active && resolvedStatus ? <p role="status" className="text-sm">
        {t(`approval.${resolvedStatus}`)}
      </p> : null}
      {preview ? <OutreachPreviewBlocks preview={preview} recorded={!active} /> : null}
      {active && fresh ? <p className="text-sm text-[color:var(--tx2)]">
        {t(fresh.preview.recipients > 0 ? 'review.irreversible' : 'review.nobody')}
      </p> : null}
      <FormError>{resolve.isError ? refusal(resolve.error, t('review.sendFailed')) : null}</FormError>
      {active ? <FormActions>
        <button className="admin-button admin-button-secondary" disabled={resolve.isPending}
          onClick={() => answer('rejected')} type="button">{t('actions.cancel')}</button>
        <button className="admin-button admin-button-primary" disabled={!ready || resolve.isPending}
          onClick={() => answer('approved')} type="button">{t('review.send')}</button>
      </FormActions> : null}
      {batchId ? <button className="admin-button admin-button-secondary justify-self-start"
        onClick={() => open(outreachBatchPath(batchId))} type="button">{t('table.open', {
          name: preview?.name ?? t('home.title') })}</button> : null}
    </section>
  )
}
