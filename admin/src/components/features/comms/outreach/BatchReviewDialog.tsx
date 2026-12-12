import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OutreachBatchPreview } from '@nessie/schemas'

import { useSendOutreachBatch } from '../../../../facades/comms/outreach'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { outreachErrorCode, useOutreachRefusal } from './outreach-errors'
import { OutreachPreviewBlocks, OutreachReviewReading } from './OutreachPreviewBlocks'
import { useOutreachReview } from './useOutreachReview'

/**
 * Review: what pressing Send would do, as the approval card shows it — the
 * channel, how many people, who is left out and why, the text in every
 * language with its first recipient's values filled in, and the cost. It is
 * the same `OutreachPreviewBlocks` the approval card draws, so a person
 * reviewing here and an approver answering an agent's card read the same
 * thing. Send cannot be taken back, so the button stays shut until all of it
 * is known.
 */
export const BatchReviewDialog = ({ batch, onClose, onSent }: {
  batch: { id: string; revision: number }
  onClose: () => void
  onSent: () => void
}) => {
  const { t } = useTranslation('commsOutreach')
  const refusal = useOutreachRefusal()
  const { changed, reread, retry, state } = useOutreachReview(batch.id)
  const send = useSendOutreachBatch()
  const [error, setError] = useState('')
  const preview: OutreachBatchPreview | null = state.phase === 'ready' && state.preview.batchId === batch.id
    ? state.preview : null
  const count = preview?.recipients ?? 0
  const scheduled = Boolean(preview?.scheduledFor)
  const press = () => {
    if (!preview || count === 0 || state.phase !== 'ready') return
    setError('')
    send.mutateAsync({ expectedRevision: state.revision, id: batch.id }).then(onSent).catch((failure: unknown) => {
      // The audience moved under the dialog: the number on the button is no longer the truth, so it reads again.
      if (['OUTREACH_AUDIENCE_NOT_READY', 'OUTREACH_REVISION_CONFLICT', 'OUTREACH_RENDERING_STALE']
        .includes(outreachErrorCode(failure) ?? '')) reread()
      else setError(refusal(failure, t('review.sendFailed')))
    })
  }
  return (
    <Dialog
      dismissDisabled={send.isPending}
      footer={(
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={send.isPending} onClick={onClose} type="button">
            {t('actions.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={!preview || count === 0 || send.isPending}
            onClick={press} type="button">
            {count > 0 ? t(scheduled ? 'review.confirmScheduled' : 'review.confirm', { count }) : t('review.send')}
          </button>
        </FormActions>
      )}
      onClose={onClose}
      open
      size="lg"
      title={t('review.title')}
    >
      <div className="grid gap-4 pt-3">
        {changed ? <p className="text-sm text-[color:var(--tx2)]">{t('review.changed')}</p> : null}
        <OutreachReviewReading onRetry={retry} state={state} />
        {preview ? (
          <>
            <OutreachPreviewBlocks preview={preview} />
            <p className="text-sm text-[color:var(--tx2)]">
              {count === 0 ? t('review.nobody') : t('review.irreversible')}
            </p>
          </>
        ) : null}
        <FormError>{error}</FormError>
      </div>
    </Dialog>
  )
}
