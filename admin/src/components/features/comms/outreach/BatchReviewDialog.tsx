import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OutreachBatchPreview } from '@nessie/schemas'

import { useSendOutreachBatch } from '../../../../facades/comms/outreach'
import { FormDialog } from '../../../shared/FormDialog'
import { outreachErrorCode, useOutreachRefusal } from './outreach-errors'
import { OutreachPreviewBlocks, OutreachReviewReading } from './OutreachPreviewBlocks'
import { useOutreachReview } from './useOutreachReview'

/** Review what pressing Send would do: channel, recipient counts, preview, and cost. */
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
      if (['OUTREACH_AUDIENCE_NOT_READY', 'OUTREACH_REVISION_CONFLICT', 'OUTREACH_RENDERING_STALE']
        .includes(outreachErrorCode(failure) ?? '')) reread()
      else setError(refusal(failure, t('review.sendFailed')))
    })
  }
  return (
    <FormDialog
      cancelLabel={t('actions.cancel')}
      error={error || null}
      onClose={onClose}
      onSubmit={(event) => { event.preventDefault(); press() }}
      open
      pending={send.isPending}
      size="lg"
      submitDisabled={!preview || count === 0}
      submitLabel={count > 0 ? t(scheduled ? 'review.confirmScheduled' : 'review.confirm', { count }) : t('review.send')}
      title={t('review.title')}
    >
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
    </FormDialog>
  )
}
