import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OutreachBatchSummary } from '@nessie/schemas'

import { useCancelOutreachBatch } from '../../../../facades/comms/outreach'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { FormError } from '../../../shared/FormActions'
import { useOutreachRefusal } from './outreach-errors'

/**
 * Cancel, after it asks. Before anything went the batch simply ends; while it
 * is going out the messages not yet handed over stop, and what a provider
 * already took is not recalled — the dialog says which of the two it is.
 */
export const CancelBatchDialog = ({ batch, onClose }: {
  batch: Pick<OutreachBatchSummary, 'counts' | 'id' | 'name' | 'status'> | null
  onClose: () => void
}) => {
  const { t } = useTranslation('commsOutreach')
  const refusal = useOutreachRefusal()
  const cancel = useCancelOutreachBatch()
  const [error, setError] = useState('')
  const id = batch?.id ?? null
  useEffect(() => { if (id) setError('') }, [id])
  const going = batch?.status === 'sending' || batch?.status === 'paused'
  return (
    <ConfirmDialog
      body={(
        <div className="grid gap-3">
          <p>{going ? t('cancel.goingBody', { count: batch?.counts.pending ?? 0 }) : t('cancel.body')}</p>
          <FormError>{error}</FormError>
        </div>
      )}
      cancelLabel={t('cancel.keep')}
      confirmLabel={going ? t('cancel.stop') : t('actions.cancelBatch')}
      destructive
      onCancel={onClose}
      onConfirm={() => {
        if (!batch) return
        setError('')
        cancel.mutateAsync(batch.id).then(onClose)
          .catch((failure: unknown) => setError(refusal(failure, t('cancel.failed'))))
      }}
      open={batch !== null}
      pending={cancel.isPending}
      title={t(going ? 'cancelStopTitle' : 'cancel.title', { name: batch?.name ?? '' })}
    />
  )
}
