import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { useOutreachBatches } from '../../../../facades/comms/outreach'
import { useConsumedIntents } from '../../../../navigation/intent'
import { useTabParam } from '../../../../navigation/useTabParam'
import { EmptyState } from '../../../shared/EmptyState'
import { HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { QueryState } from '../../../shared/QueryState'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { BatchesTable } from './BatchesTable'
import { NewBatchDialog } from './NewBatchDialog'
import { OutreachHelpRail } from './OutreachHelpRail'
import { OutreachTemplatesTab } from '../outreach-templates/OutreachTemplatesTab'
import { OUTREACH_HOME_TABS, type OutreachHomeTab } from '../../../../facades/comms/outreach-paths'
import { sendableEndpoints } from './outreach-model'

/** A list's "Message this list…" arrives as `?new=1&list=<id>`, once. */
const NEW_INTENT = ['new', 'list'] as const

/**
 * Clients › Outreach: one message to many people on one Clients channel. A
 * person with no batch yet reads what a batch is and the one button that
 * starts it; everyone else lands on the batches, newest first, with a batch an
 * agent proposed waiting among them. Which of the two it is is not known until
 * the batches are in, so until then the page shows rows arriving.
 */
export const OutreachHome = ({ initialHelpOpen, onOpenBatch }: {
  /** Open or closed to start; absent, open on a wide screen and closed where it would be a drawer. */
  initialHelpOpen?: boolean
  onOpenBatch: (id: string) => void
}) => {
  const { t } = useTranslation('commsOutreach')
  const help = useHelpRail('outreach', initialHelpOpen)
  const [tab] = useTabParam<OutreachHomeTab>('tab', OUTREACH_HOME_TABS, 'batches')
  const batches = useOutreachBatches({}, tab === 'batches')
  const lists = useContactLists()
  const endpoints = useCommsEndpoints()
  const [creating, setCreating] = useState<{ listId: string | null } | null>(null)
  const arrival = useConsumedIntents(NEW_INTENT)
  useEffect(() => {
    // Keyed on the arrival, not its value: each link opens the dialog once, and closing it stays closed.
    if (arrival.serial > 0 && arrival.values.new === '1') setCreating({ listId: arrival.values.list })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the values belong to the arrival `serial` counts.
  }, [arrival.serial])

  const rows = batches.data?.pages.flatMap((page) => page.rows) ?? []
  const loaded = batches.data !== undefined
  const firstTime = loaded && rows.length === 0
  const newBatch = () => setCreating({ listId: null })
  const actions: PageHeaderAction[] = tab !== 'batches' || !loaded || firstTime ? [] : [
    { icon: 'plus', id: 'new-batch', label: t('home.newBatch'), onSelect: newBatch, primary: true, priority: 100 },
  ]

  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<OutreachHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}>
      <ScreenHeader actions={actions} title={tab === 'templates' ? t('home.templatesTitle') : t('home.title')} />
      <PageBody className="gap-5">
        {tab === 'templates' ? <OutreachTemplatesTab /> : !loaded && !batches.isError ? (
          // Rows arriving, in the table's own frame: the page does not yet know whether there is anything to list.
          <BatchesTable batches={[]} loading onOpen={onOpenBatch} />
        ) : (
          <QueryState errorLabel={t('home.loadFailed')} loadingLabel={t('home.loading')} query={batches}>
            {() => firstTime ? (
              <EmptyState
                action={(
                  <button className="admin-button admin-button-primary admin-button-compact" onClick={newBatch} type="button">
                    {t('home.newBatch')}
                  </button>
                )}
                title={t('home.firstTime.title')}
              >
                {t('home.firstTime.body')}
              </EmptyState>
            ) : (
              <>
                <BatchesTable batches={rows} onOpen={onOpenBatch} />
                {batches.hasNextPage ? (
                  <div className="flex justify-center">
                    <button className="admin-button admin-button-secondary" disabled={batches.isFetchingNextPage}
                      onClick={() => void batches.fetchNextPage()} type="button">
                      {t(batches.isFetchingNextPage ? 'home.loadingMore' : 'home.more')}
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </QueryState>
        )}
      </PageBody>
      {creating ? (
        <NewBatchDialog
          endpoints={sendableEndpoints(endpoints.data?.endpoints ?? [])}
          initialListId={creating.listId}
          lists={lists.data ?? []}
          onClose={() => setCreating(null)}
          onCreated={(id) => { setCreating(null); onOpenBatch(id) }}
        />
      ) : null}
    </HelpRailLayout>
  )
}
