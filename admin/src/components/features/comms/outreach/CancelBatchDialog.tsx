import { useTranslation } from 'react-i18next'
import type { OutreachBatchSummary } from '@nessie/schemas'

import { useCancelOutreachBatch } from '../../../../facades/comms/outreach'
import { PublicFormConfirmDialog } from '../public-forms/PublicFormDialogs'
import { useOutreachRefusal } from './outreach-errors'

/** Cancel a batch after asking; reflects whether messages are already sending. */
export const CancelBatchDialog = ({ batch, onClose }: {
  batch: Pick<OutreachBatchSummary, 'counts' | 'id' | 'name' | 'status'> | null
  onClose: () => void
}) => {
  const { t } = useTranslation('commsOutreach')
  const refusal = useOutreachRefusal()
  const cancel = useCancelOutreachBatch()
  const going = batch?.status === 'sending' || batch?.status === 'paused'
  return (
    <PublicFormConfirmDialog
      body={going ? t('cancel.goingBody', { count: batch?.counts.pending ?? 0 }) : t('cancel.body')}
      cancelLabel={t('cancel.keep')}
      confirmLabel={going ? t('cancel.stop') : t('actions.cancelBatch')}
      errorFallback={t('cancel.failed')}
      formatError={refusal}
      mutation={cancel}
      onClose={onClose}
      onSuccess={onClose}
      open={batch !== null}
      title={t(going ? 'cancelStopTitle' : 'cancel.title', { name: batch?.name ?? '' })}
      variables={batch?.id ?? null}
    />
  )
}
