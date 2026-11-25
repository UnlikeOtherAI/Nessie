import { LoadMoreButton } from '../../../shared/LoadMoreButton'
import { useTranslation } from 'react-i18next'

import { useCommsConversations } from '../../../../facades/comms/hooks'
import { useOutboxItems } from '../../../../facades/comms/outbox'
import { outboxItemPath } from '../../../../facades/comms/outbox-model'
import { commsReadAccessDenied } from '../../../../facades/comms/refresh'
import { OutboxQueueRow } from '../outbox/OutboxQueueRow'
import { useNow } from '../../../../hooks/useNow'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { ActorName, shortId } from '../../../shared/ActorName'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { Row, RowList } from '../../../shared/RowList'
import { CommsQueueRow } from '../CommsQueueRow'
import type { ReviewContact } from './merge-review'

/** The contact's conversations, as the Inbox draws them, newest first, in every state. */
export const ContactConversations = ({ contactId }: { contactId: string }) => {
  const { t } = useTranslation('commsCrm')
  const conversations = useCommsConversations({ view: 'all', sort: 'newest', contact: contactId })
  const rows = conversations.data?.pages.flatMap((page) => page.conversations) ?? []
  const { t: outbox } = useTranslation('commsOutbox')
  const bounces = useOutboxItems({ view: 'sent', contactId, delivery: 'bounced' })
  const bounced = commsReadAccessDenied(bounces) ? [] : bounces.data?.items ?? []
  const now = useNow(60_000)
  // Opened from here, a conversation's own queue is this contact's, in every state.
  const queryString = new URLSearchParams({ view: 'all', state: 'all', contact: contactId }).toString()
  return (
    <div className="grid gap-3">
      {bounced.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)]">
          <h3 className="px-3 py-2 text-sm font-semibold">{outbox('tracking.emailBounced')}</h3>
          {bounced.map(item => (
            <OutboxQueueRow item={item} key={item.id} now={now} selected={false}
              to={outboxItemPath(item.id, { view: 'sent', delivery: 'bounced' })} />
          ))}
          <LoadMoreButton className="admin-button admin-button-secondary admin-button-compact m-2" query={bounces}>
            {outbox('queue.more')}
          </LoadMoreButton>
        </section>
      )}
      <QueryState
        emptyLabel={t('contact.noConversations')}
        errorLabel={t('contact.conversationsFailed')}
        isEmpty={rows.length === 0}
        loadingLabel={t('contact.conversationsLoading')}
        query={conversations}
      >
        {() => (
          <div className="grid gap-3">
            <div className="overflow-hidden rounded-xl border border-[color:var(--sep)] bg-[color:var(--panel)]">
              {rows.map((conversation) => (
                <CommsQueueRow
                  conversation={conversation}
                  key={conversation.id}
                  now={now}
                  queryString={queryString}
                  selected={false}
                />
              ))}
            </div>
            <LoadMoreButton className="admin-button admin-button-secondary admin-button-compact justify-self-start" query={conversations}>
              {t('contact.moreConversations')}
            </LoadMoreButton>
          </div>
        )}
      </QueryState>
    </div>
  )
}

type HistoryEntry = { at: string; key: string; text: string; actor: { userId: string; label: string | null } | null }

/**
 * What has been decided about this contact, newest first: the merges into it
 * and their undoing, and its record link. The wire carries the contact's ten
 * latest merges and its live link, so those are the entries it can name.
 */
export const ContactHistory = ({ contact }: { contact: ReviewContact }) => {
  const { t, i18n } = useTranslation('commsCrm')
  const entries: HistoryEntry[] = []
  for (const merge of contact.merges) {
    if (merge.survivorId !== contact.id) continue
    entries.push({ at: merge.mergedAt, key: `merged-${merge.id}`, actor: merge.actor,
      text: t('contact.history.merged', { name: merge.mergedLabel }) })
    if (merge.unmergedAt) {
      entries.push({ at: merge.unmergedAt, key: `unmerged-${merge.id}`, actor: null,
        text: t('contact.history.unmerged', { name: merge.mergedLabel }) })
    }
  }
  const link = contact.recordLink
  if (link?.status === 'ready') {
    entries.push({ at: link.linkedAt, key: `linked-${link.id}`, actor: link.linkedBy,
      text: t('contact.history.linked', { record: link.record.displayName }) })
  }
  entries.sort((a, b) => b.at.localeCompare(a.at))
  if (entries.length === 0) return <EmptyState>{t('contact.historyEmpty')}</EmptyState>
  return (
    <RowList label={t('contact.sections.history')}>
      {entries.map((entry) => (
        <Row
          key={entry.key}
          subtitle={(
            <>
              {entry.actor ? (
                <>
                  <ActorName actor={{
                    id: entry.actor.userId, kind: 'user',
                    name: entry.actor.label || shortId(entry.actor.userId), named: Boolean(entry.actor.label),
                  }}
                  />
                  {' · '}
                </>
              ) : null}
              <time dateTime={entry.at} title={new Date(entry.at).toLocaleString(i18n.language)}>
                {formatRelativeTime(entry.at, i18n.language)}
              </time>
            </>
          )}
          title={entry.text}
        />
      ))}
    </RowList>
  )
}
