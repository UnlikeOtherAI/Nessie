import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import {
  NEWSLETTER_RECIPIENT_FILTERS,
  type NewsletterCampaignCounts,
  type NewsletterRecipientFilter,
  type NewsletterRecordRef,
} from '@nessie/schemas'

import { useNewsletterRecipients } from '../../../../facades/comms-newsletter/hooks'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { EmptyState } from '../../../shared/EmptyState'
import { ListToolbar } from '../../../shared/ListToolbar'
import { QueryState } from '../../../shared/QueryState'
import { recipientFilterCounts } from './newsletter-model'
import { NewsletterRecipientsTable } from './RecipientsTable'

const SEARCH_DELAY_MS = 300

/**
 * A campaign's recipients, person by person. The server holds them: the
 * outcome strip and the search are its query, a page arrives at a time, and
 * more load when asked for. The strip's numbers are the whole send's, from
 * the campaign's own counts, so they do not change with the page on screen;
 * "Showing 50 of 1,812" is the server's total for what is being listed.
 */
export const RecipientsTab = ({ campaignId, counts, onOpenRecord }: {
  campaignId: string
  counts: NewsletterCampaignCounts | null
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [show, setShow] = useTabParam<NewsletterRecipientFilter>('show', NEWSLETTER_RECIPIENT_FILTERS, 'all')
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const [draft, setDraft] = useState(query)
  const [synced, setSynced] = useState(query)
  if (synced !== query) {
    setSynced(query)
    setDraft(query)
  }
  useEffect(() => {
    if (draft.trim() === query) return undefined
    // Every search is a read of the server, so it waits for the typing to settle.
    const timer = window.setTimeout(() => setParams((previous) => {
      const next = new URLSearchParams(previous)
      if (draft.trim()) next.set('q', draft.trim())
      else next.delete('q')
      return next
    }, { replace: true }), SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [draft, query, setParams])

  const recipients = useNewsletterRecipients(campaignId, show, query)
  const rows = recipients.data?.pages.flatMap((page) => page.rows) ?? []
  const total = recipients.data?.pages[0]?.meta.total
  const stripCounts = counts ? recipientFilterCounts(counts) : null
  const loaded = recipients.data !== undefined

  return (
    <>
      <ListToolbar
        count={!loaded ? undefined : total !== undefined && rows.length < total
          ? t('recipients.showing', { shown: rows.length, total })
          : t('recipients.count', { count: total ?? rows.length })}
        search={{ label: t('recipients.search'), onChange: setDraft, value: draft }}
      >
        <TabBar
          ariaLabel={t('recipients.filterLabel')}
          items={NEWSLETTER_RECIPIENT_FILTERS.map((value) => ({
            count: stripCounts?.[value], label: t(`recipients.filters.${value}`), value,
          }))}
          onChange={setShow}
          role="radiogroup"
          size="sm"
          value={show}
        />
      </ListToolbar>
      {!loaded && !recipients.isError ? <NewsletterRecipientsTable loading onOpen={() => undefined} rows={[]} /> : (
        <QueryState errorLabel={t('recipients.loadFailed')} loadingLabel={t('recipients.loading')} query={recipients}>
          {() => rows.length === 0 ? <EmptyState>{t('recipients.empty')}</EmptyState> : (
            <>
              <NewsletterRecipientsTable onOpen={(row) => onOpenRecord(row.record)} rows={rows} />
              {recipients.hasNextPage ? (
                <div className="flex justify-center">
                  <button className="admin-button admin-button-secondary" disabled={recipients.isFetchingNextPage}
                    onClick={() => void recipients.fetchNextPage()} type="button">
                    {t(recipients.isFetchingNextPage ? 'recipients.loadingMore' : 'recipients.more')}
                  </button>
                </div>
              ) : null}
            </>
          )}
        </QueryState>
      )}
    </>
  )
}
