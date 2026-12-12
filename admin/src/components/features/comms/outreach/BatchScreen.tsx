import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'

import { useOutreachBatch } from '../../../../facades/comms/outreach'
import { EmptyState } from '../../../shared/EmptyState'
import { PageBody } from '../../../shared/PageBody'
import { QueryState } from '../../../shared/QueryState'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { BatchDelivery } from './BatchDelivery'
import { BatchSetup } from './BatchSetup'
import { hasGone } from './outreach-model'

/**
 * One batch: its setup until it goes, its delivery from then on. Which of the
 * two it is is the batch's own status, so a Send made here, by a colleague or
 * on an agent's card turns the page over by itself. A batch that is not the
 * team's is simply not there.
 */
export const BatchScreen = ({ batchId, now, onBack, onOpen }: {
  batchId: string
  now: number
  onBack: () => void
  /** Opens a recipient's conversation or contact. */
  onOpen: (path: string) => void
}) => {
  const { t } = useTranslation('commsOutreach')
  const batch = useOutreachBatch(batchId)
  if (!batch.data) {
    const gone = batch.error instanceof ApiClientError && batch.error.status === 404
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader onBack={onBack} title={t('home.title')} />
        <PageBody>
          {gone ? <EmptyState>{t('batch.notFound')}</EmptyState> : (
            <QueryState errorLabel={t('batch.loadFailed')} loadingLabel={t('batch.loading')} query={batch}>
              {() => null}
            </QueryState>
          )}
        </PageBody>
      </div>
    )
  }
  const ended = batch.data.status === 'cancelled' || batch.data.status === 'rejected'
  return (
    <div className="flex h-full min-h-0 flex-col">
      {hasGone(batch.data.status) || ended
        ? <BatchDelivery batch={batch.data} onBack={onBack} onOpen={onOpen} />
        // A draft opened after another holds its own fields: nothing typed into one may land in the next.
        : <BatchSetup batch={batch.data} key={batch.data.id} now={now} onBack={onBack} />}
    </div>
  )
}
