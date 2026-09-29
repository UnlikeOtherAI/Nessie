import type { CommsContactRecordLink } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { crmRecordPath } from '../../../../facades/comms-crm/records'

import { useCommsConversations } from '../../../../facades/comms/hooks'
import { useCustomerAuthorities } from '../../../../facades/comms-crm/hooks'
import { useNow } from '../../../../hooks/useNow'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { ActorName, shortId } from '../../../shared/ActorName'
import { EmptyState } from '../../../shared/EmptyState'
import { QueryState } from '../../../shared/QueryState'
import { Row, RowList } from '../../../shared/RowList'
import { CommsQueueRow } from '../CommsQueueRow'
import { customerRecordSeed } from '../customer-avatar'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import type { ReviewContact } from './merge-review'

const PROVIDER_KEYS = { deepcrm: 'settings.deepCrm', hubspot: 'settings.hubSpot' } as const

/**
 * The contact's CRM record (surfaces.md §3.3), read live: linked, with Open in
 * HubSpot where HubSpot has a page (DeepCRM is headless), Change and Unlink;
 * unlinked, with Link; or why the record cannot be shown.
 */
export const ContactRecordSection = ({ contact, onChange, onRetry, onUnlink, standing }: {
  contact: ReviewContact
  onChange: () => void
  onRetry: () => void
  onUnlink: () => void
  standing: string | undefined
}) => {
  const { t } = useTranslation('commsCrm')
  const authorities = useCustomerAuthorities()
  const link: CommsContactRecordLink | null = contact.recordLink
  const actionButton = (label: string, onSelect: () => void) => (
    <button
      className="admin-button admin-button-secondary admin-button-compact"
      disabled={!contact.canAct}
      onClick={onSelect}
      title={standing}
      type="button"
    >
      {label}
    </button>
  )
  if (!link) {
    return (
      <EmptyState action={actionButton(t('contact.link'), onChange)}>{t('contact.notLinked')}</EmptyState>
    )
  }
  const provider = t(PROVIDER_KEYS[link.key.provider])
  if (link.status === 'restricted') return <EmptyState>{t('contact.restricted')}</EmptyState>
  if (link.status === 'unavailable') {
    return (
      <EmptyState action={(
        <button className="admin-button admin-button-secondary admin-button-compact" onClick={onRetry} type="button">
          {t('contact.retry')}
        </button>
      )}
      >
        {t('contact.unavailable', { provider })}
      </EmptyState>
    )
  }
  const portal = authorities.data?.authorities.find((row) => row.teamId === contact.teamId)?.providerAccountId
  const hubSpotPage = link.key.provider === 'hubspot' && portal
    ? `https://app.hubspot.com/contacts/${encodeURIComponent(portal)}/record/0-1/${encodeURIComponent(link.key.recordId)}`
    : null
  // One record row whose actions wrap beneath the name when the column is
  // narrow, rather than squeezing the name out of a phone's row.
  return (
    <RowList label={t('contact.record')}>
      <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
        <div className="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <CustomerIdentityTile name={link.record.displayName} seed={customerRecordSeed(link.key)} size={30} />
          <div className="min-w-0">
            <div className="truncate font-semibold text-[color:var(--tx)]">{link.record.displayName}</div>
            <div className="truncate text-xs text-[color:var(--tx3)]">
              {[
                link.record.companyLabel,
                link.record.lifecycle ? `${t('contact.lifecycle')}: ${link.record.lifecycle}` : null,
                link.record.ownerLabel ? `${t('contact.owner')}: ${link.record.ownerLabel}` : null,
                provider,
              ].filter(Boolean).join(' · ')}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link className="admin-button admin-button-secondary admin-button-compact"
            to={crmRecordPath({ kind: 'contacts', teamId: contact.teamId, provider: link.key.provider }, link.key.recordId)}
          >{t('fields.editRecord')}</Link>
          {hubSpotPage ? (
            <a
              className="admin-button admin-button-secondary admin-button-compact"
              href={hubSpotPage}
              rel="noreferrer"
              target="_blank"
            >
              {t('contact.openHubSpot')}
            </a>
          ) : null}
          {actionButton(t('contact.change'), onChange)}
          {actionButton(t('contact.unlink'), onUnlink)}
        </div>
      </li>
    </RowList>
  )
}

/** The contact's conversations, as the Inbox draws them, newest first, in every state. */
export const ContactConversations = ({ contactId }: { contactId: string }) => {
  const { t } = useTranslation('commsCrm')
  const conversations = useCommsConversations({ view: 'all', sort: 'newest', contact: contactId })
  const rows = conversations.data?.pages.flatMap((page) => page.conversations) ?? []
  const now = useNow(60_000)
  // Opened from here, a conversation's own queue is this contact's, in every state.
  const queryString = new URLSearchParams({ view: 'all', state: 'all', contact: contactId }).toString()
  return (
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
          {conversations.hasNextPage ? (
            <button
              className="admin-button admin-button-secondary admin-button-compact justify-self-start"
              disabled={conversations.isFetchingNextPage}
              onClick={() => void conversations.fetchNextPage()}
              type="button"
            >
              {t('contact.moreConversations')}
            </button>
          ) : null}
        </div>
      )}
    </QueryState>
  )
}

type HistoryEntry = { at: string; key: string; text: string; actor: { userId: string; label: string } | null }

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
