import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import type { OutreachBatchCounts, OutreachRecipient } from '@nessie/schemas'

import { useOutreachRecipients } from '../../../../facades/comms/outreach'
import { useTabParam } from '../../../../navigation/useTabParam'
import { TabBar } from '../../../primitives/TabBar'
import { EmptyState } from '../../../shared/EmptyState'
import { ListToolbar } from '../../../shared/ListToolbar'
import { QueryState } from '../../../shared/QueryState'
import { RecipientsTable } from '../delivery/RecipientsTable'
import { formatMoment } from '../newsletter/newsletter-format'
import { RECIPIENT_FILTERS, RECIPIENT_TONE, recipientFilterState, type RecipientFilter } from './outreach-model'

const SEARCH_DELAY_MS = 300

/** Where a recipient row opens: the conversation the message started, else the person's contact. */
export const recipientDestination = (row: OutreachRecipient): string | null =>
  row.conversationId ? `/comms/conversations/${encodeURIComponent(row.conversationId)}`
    : row.contactId ? `/comms/customers/${encodeURIComponent(row.contactId)}` : null

const stripCounts = (counts: OutreachBatchCounts): Record<RecipientFilter, number> => ({
  all: counts.recipients, failed: counts.failed, pending: counts.pending, sent: counts.sent,
  skipped: counts.skipped, unknown: counts.unknown,
})

/**
 * A batch's recipients, person by person. The server holds them: the state
 * strip and the search are its query, a page arrives at a time. The strip's
 * numbers are the whole batch's, from its own counts. A row opens the
 * conversation its message started, where the reply is, or the person's
 * contact when nothing was sent.
 */
export const OutreachRecipientsTab = ({ batchId, counts, onOpen }: {
  batchId: string
  counts: OutreachBatchCounts
  onOpen: (path: string) => void
}) => {
  const { i18n, t } = useTranslation('commsOutreach')
  const [show, setShow] = useTabParam<RecipientFilter>('show', RECIPIENT_FILTERS, 'all')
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

  const recipients = useOutreachRecipients(batchId, recipientFilterState(show), query)
  const { refetch } = recipients
  useEffect(() => {
    // The batch's live counts can settle before this independently cached
    // report. Refresh its rows on progress, including the final settlement.
    void refetch()
  }, [batchId, counts.failed, counts.pending, counts.recipients, counts.replied,
    counts.sent, counts.skipped, counts.unknown, refetch])
  const rows = recipients.data?.pages.flatMap((page) => page.rows) ?? []
  const total = recipients.data?.pages[0]?.meta.total
  const loaded = recipients.data !== undefined
  const strip = stripCounts(counts)
  // The line under the state: why nobody sent it, the provider's refusal, or when it went.
  const detail = (row: OutreachRecipient): string => {
    if (row.state === 'skipped' && row.skipReason) return t(`skipReasons.${row.skipReason}`)
    if (row.state === 'failed') return row.failure ? t('recipients.failedWith', { code: row.failure }) : ''
    if (row.state === 'unknown') return t('recipients.unknownDetail')
    if (row.state === 'sent' && row.sentAt) return formatMoment(row.sentAt, i18n.language)
    return ''
  }
  const table = (loading: boolean) => (
    <RecipientsTable
      canOpen={(row) => recipientDestination(row) !== null}
      columns={[{ header: t('recipients.language'), hideWhenNarrow: true, key: 'language', render: (row) => row.language }]}
      headers={{ outcome: t('recipients.outcome'), person: t('recipients.person') }}
      label={t('recipients.label')}
      loading={loading}
      onOpen={(row) => { const path = recipientDestination(row); if (path) onOpen(path) }}
      openLabel={(row) => t(row.conversationId ? 'recipients.openConversation' : 'recipients.openContact',
        { name: row.name || row.address })}
      outcome={(row) => ({ detail: detail(row), label: t(`recipientStates.${row.state}`), tone: RECIPIENT_TONE[row.state] })}
      person={(row) => ({ address: row.address, name: row.name })}
      rowKey={(row) => row.id}
      rows={rows}
    />
  )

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
          items={RECIPIENT_FILTERS.map((value) => ({ count: strip[value], label: t(`recipients.filters.${value}`), value }))}
          onChange={setShow}
          role="radiogroup"
          size="sm"
          value={show}
        />
      </ListToolbar>
      {!loaded && !recipients.isError ? table(true) : (
        <QueryState errorLabel={t('recipients.loadFailed')} loadingLabel={t('recipients.loading')} query={recipients}>
          {() => rows.length === 0 ? <EmptyState>{t('recipients.empty')}</EmptyState> : (
            <>
              {table(false)}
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
