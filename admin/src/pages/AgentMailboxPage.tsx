import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { MailConversation } from '../components/features/mailbox/MailConversation'
import { MailboxThreadList, MailboxWorkspace } from '../components/features/mailbox/MailboxWorkspace'
import { Notice } from '../components/primitives/Notice'
import { TabBar } from '../components/primitives/TabBar'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { AgentAvatar } from '../components/shared/AgentAvatar'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import type { EmailMessageRecord } from '@nessie/schemas'
import {
  useAgentMailbox, useMailboxConversation, useMailboxConversations, useMailboxFolderAction, useMailboxSearch,
  type MailboxMessageAction,
} from '../facades/agent-mailbox/hooks'
import { formErrorMessage } from '../facades/forms/form-errors'
import { useAgents } from '../facades/agents/queries'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useTabParam } from '../navigation/useTabParam'

/** What a manager may do with a received message, by where it sits. */
const MESSAGE_ACTIONS: Record<EmailMessageRecord['folder'], readonly MailboxMessageAction[]> = {
  inbox: ['spam', 'block'], quarantine: ['release', 'spam', 'block'], spam: ['restore', 'block'],
  sent: [], screening: [],
}
const ACTION_NOTICE: Record<MailboxMessageAction, string> = {
  spam: 'mailbox.markedSpam', block: 'mailbox.blocked', restore: 'mailbox.restored', release: 'mailbox.released',
}
const ACTION_LABEL: Record<MailboxMessageAction, string> = {
  spam: 'mailbox.markSpam', block: 'mailbox.block', restore: 'mailbox.restore', release: 'mailbox.release',
}

/**
 * Email's home; Access and agent details are its contextual doorways. People
 * read every thread here but never write: they ask the agent, and every email
 * it writes waits for a person's Send.
 */
export const AgentMailboxPage = () => {
  const { t, i18n } = useTranslation('agents')
  const { agentId } = useParams<{ agentId: string }>()
  const [params, setParams] = useSearchParams()
  const [filter, setFilter] = useTabParam('mailboxFilter', ['inbox', 'sent', 'quarantine', 'spam'] as const, 'inbox', {
    clears: ['conversation', 'message', 'q', 'cursor', 'page'],
  })
  const query = params.get('q') ?? ''
  const [search, setSearch] = useState(query)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionNotice, setActionNotice] = useState<string | null>(null)
  const agentsQuery = useAgents({ scope: 'all' })
  const { token } = useAuthSession()
  const layout = useNavigationLayout()
  const mailboxQuery = useAgentMailbox(agentId)
  const mailbox = mailboxQuery.data
  const list = useMailboxConversations(mailbox ? agentId : undefined, filter)
  const conversationsQuery = list.query
  const held = filter === 'spam' || filter === 'quarantine'
  const searchQuery = useMailboxSearch(mailbox ? agentId : undefined, held ? '' : query)
  const folderAction = useMailboxFolderAction(agentId)
  const searching = Boolean(query && !held)
  const conversations = list.items
  const results = searchQuery.data?.results ?? []
  const selectedId = params.get('conversation') ?? (searching ? results[0]?.conversationId : conversations[0]?.id)
  const messagesQuery = useMailboxConversation(mailbox ? agentId : undefined, selectedId, filter)
  const selected = conversations.find((conversation) => conversation.id === selectedId)
  const agent = agentsQuery.data?.find((row) => row.id === agentId)
  const name = agent?.name ?? t('detail.title')
  const changeParams = (patch: Record<string, string | null>) => setParams((current) => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) next.delete(key)
      else next.set(key, value)
    }
    return next
  }, { replace: true })

  useEffect(() => { setSearch(query) }, [query])
  useEffect(() => {
    if (!selectedId || params.get('conversation') === selectedId) return
    const next = new URLSearchParams(params)
    next.set('conversation', selectedId)
    setParams(next, { replace: true })
  }, [params, selectedId, setParams])
  useEffect(() => {
    const message = params.get('message')
    if (message && messagesQuery.data) document.getElementById(`mail-message-${message}`)?.scrollIntoView({ block: 'nearest' })
  }, [messagesQuery.data, params])

  return (
    <div className="flex h-full min-w-0 flex-col">
      <ScreenHeader leading={<AgentAvatar agent={agent} agentId={agentId} size="sm" token={token} />}
        title={t('mailbox.title', { name })} />
      <QueryState className="p-6" errorLabel={t('mailbox.loadFailed')} loadingLabel={t('email.loading')} query={mailboxQuery}>
        {() => !mailbox ? (
          <p className="p-6 text-sm text-[color:var(--tx3)]">
            {t('mailbox.noAddressHelp')}{' '}
            <Link className="text-[color:var(--lnk)] hover:underline" to={`/admin/agents/${agentId}?tab=access`}>
              {t('mailbox.openAccess')}
            </Link>
          </p>
        ) : <>
          {/* The id-based address is long; one small line keeps the list readable on a phone. */}
          <div className="shrink-0 border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-2">
            <p className="break-all text-xs text-[color:var(--tx2)]">{mailbox.address}</p>
            {!mailbox.enabled ? <p className="mt-1 text-xs text-[color:var(--tx3)]">{t('email.disabledHelp')}</p> : null}
            {actionError ? <Notice tone="danger">{actionError}</Notice> : null}
            {actionNotice ? <p className="mt-1 text-sm text-[color:var(--tx2)]" role="status">{actionNotice}</p> : null}
          </div>
          <MailboxWorkspace hasListPagination={!searching && (list.pageCount > 1 || list.pageSize > 25)}
            layout={layout} conversationList={(
            <aside className="flex min-h-0 flex-col overflow-hidden" data-testid="mailbox-conversation-list">
              <div className="shrink-0 border-b border-[color:var(--sep)] p-3">
                <TabBar ariaLabel={t('mailbox.filter')} fullWidth items={[
                  { label: t('mailbox.inbox'), value: 'inbox' }, { label: t('mailbox.sent'), value: 'sent' },
                  { label: t('mailbox.quarantine'), value: 'quarantine' }, { label: t('mailbox.spam'), value: 'spam' },
                ]} onChange={(value) => {
                  setActionNotice(null)
                  setActionError(null)
                  setFilter(value)
                }} role="radiogroup" size="sm" value={filter} />
                {held ? (
                  <p className="mt-3 text-xs text-[color:var(--tx3)]">
                    {t(filter === 'spam' ? 'mailbox.spamRetention' : 'mailbox.quarantineRetention')}
                  </p>
                ) : (
                  <form className="mt-3 flex gap-2" onSubmit={(event) => {
                    event.preventDefault()
                    changeParams({ q: search.trim() || null, conversation: null, message: null })
                  }}>
                    <input aria-label={t('mailbox.search')} className="admin-input min-w-0 flex-1" type="search"
                      onChange={(event) => setSearch(event.target.value)} placeholder={t('mailbox.search')} value={search} />
                    <button className="admin-button admin-button-secondary" type="submit">{t('mailbox.searchButton')}</button>
                  </form>
                )}
              </div>
              {searching ? (
                <QueryState className="p-4" emptyLabel={t('mailbox.noResults')} errorLabel={t('mailbox.searchFailed')}
                  isEmpty={results.length === 0} loadingLabel={t('mailbox.searching')} query={searchQuery}>
                  {() => <MailboxThreadList selectedId={params.get('message') ?? results[0]?.messageId}
                    onSelect={(messageId) => {
                      const result = results.find((row) => row.messageId === messageId)
                      if (result) changeParams({ conversation: result.conversationId, message: messageId })
                    }} threads={results.map((result) => ({
                      id: result.messageId, subject: result.subject, snippet: result.snippet, participants: [],
                      lastMessageAt: result.occurredAt, messageCount: 1, awaitingApproval: false, hasBounce: false,
                    }))} />}
                </QueryState>
              ) : (
                <QueryState className="p-4" emptyLabel={t('mailbox.noConversations')} errorLabel={t('mailbox.loadFailed')}
                  isEmpty={conversations.length === 0} loadingLabel={t('mailbox.loadingConversations')} query={conversationsQuery}>
                  {() => <MailboxThreadList selectedId={selectedId} threads={conversations}
                    onSelect={(conversation) => changeParams({ conversation, message: null })} />}
                </QueryState>
              )}
              {!searching ? <div className="mt-auto shrink-0 px-3"><PaginationFooter {...list} compact /></div> : null}
            </aside>
          )} conversation={(
            <QueryState className="p-4" emptyLabel={t('mailbox.selectConversation')} errorLabel={t('mailbox.conversationFailed')}
              isEmpty={!selectedId || (messagesQuery.data?.length ?? 0) === 0}
              loadingLabel={t('mailbox.loadingMessages')} query={messagesQuery}>
              {() => <MailConversation scopeKey={JSON.stringify([mailbox.id, selectedId, filter])}
                messages={messagesQuery.data ?? []} thread={selected} token={token}
                messageActions={(message) => message.direction !== 'inbound' ? null : <>
                  {message.holdReason ? (
                    <p className="text-xs text-[color:var(--tx2)]">{t(`mailbox.holdReason.${message.holdReason}`)}</p>
                  ) : null}
                  {message.spamExpiresAt ? (
                    <p className="text-xs text-[color:var(--tx3)]">{t('mailbox.spamExpires', {
                      date: new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, { dateStyle: 'medium' }).format(new Date(message.spamExpiresAt)),
                    })}</p>
                  ) : null}
                  {mailbox.canManage ? MESSAGE_ACTIONS[message.folder].map((action) => (
                    <button className="admin-button admin-button-secondary" disabled={folderAction.isPending}
                      key={action} type="button" onClick={() => {
                        setActionError(null)
                        setActionNotice(null)
                        folderAction.mutate({ messageId: message.id, action }, {
                          onError: (error) => setActionError(formErrorMessage(error, t('mailbox.actionFailed'))),
                          onSuccess: () => {
                            setActionNotice(t(ACTION_NOTICE[action]))
                            changeParams({ conversation: null, message: null })
                          },
                        })
                      }}>{t(ACTION_LABEL[action])}</button>
                  )) : null}
                </>} />}
            </QueryState>
          )} />
        </>}
      </QueryState>
    </div>
  )
}

export default AgentMailboxPage
