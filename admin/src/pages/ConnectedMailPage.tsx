import { useOpenRoute } from '../navigation/useOpenRoute'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import type {
  ConnectedMailConversation, ConnectedMailMessage, ConnectedMailSource, ConnectedMailThreadSummary,
  MailReplyMode,
} from '@nessie/schemas'
import { reviewUrlForMailPresentation } from '@nessie/schemas'

import {
  ConnectedMailCompose,
  reviveMailComposeDraft,
  type MailComposeDraft,
} from '../components/features/connected-mail/ConnectedMailCompose'
import { ConnectedMailAccounts } from '../components/features/connected-mail/ConnectedMailAccounts'
import { ConnectedMailComposeDialog } from '../components/features/connected-mail/ConnectedMailComposeDialog'
import { useAgentCard } from '../facades/agent-cards/hooks'
import { ConnectedMailConversationView } from '../components/features/connected-mail/ConnectedMailConversation'
import { MailboxListHeader } from '../components/features/connected-mail/MailboxListHeader'
import { MailboxProblemPanel } from '../components/features/connected-mail/MailboxProblemPanel'
import {
  mailboxProblem, mailboxProblemAction, mailboxProblemSentence,
} from '../components/features/connected-mail/mailbox-problem'
import { MailboxThreadList, MailboxWorkspace, type MailboxThreadSummary } from '../components/features/mailbox/MailboxWorkspace'
import { MailProviderMark } from '../components/features/mailbox/MailProviderMark'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { QueryState } from '../components/shared/QueryState'
import { FormError } from '../components/shared/FormActions'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { mailFolderSearch, mailPath, mailReplyPath, type MailAddress, useConnectedMailAccounts, useConnectedMailConversation, useConnectedMailThreads } from '../facades/mail/hooks'
import { useMarkConnectedMailRead } from '../facades/mail/read-state'
import { formErrorMessage } from '../facades/forms/form-errors'
import { useOpenMailSettings } from '../components/features/connected-mail/useOpenMailSettings'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useTabParam } from '../navigation/useTabParam'
import { usePageSizePreference } from '../facades/pagination/usePageSizePreference'
import { PaginationFooter } from '../components/shared/PaginationFooter'

const MAIL_FILTERS = ['all', 'unread'] as const

const sourceOf = (value: string | undefined): ConnectedMailSource | null =>
  value === 'gmail' || value === 'mailbox' ? value : null

const asMailboxThread = (thread: ConnectedMailThreadSummary): MailboxThreadSummary => ({
  awaitingApproval: false,
  hasAttachments: thread.hasAttachments,
  hasBounce: false,
  id: thread.id,
  lastMessageAt: thread.receivedAt ?? new Date(0).toISOString(),
  messageCount: thread.messageCount,
  participants: thread.from ? [thread.from] : [],
  snippet: thread.snippet,
  subject: thread.subject,
  unread: thread.unread,
})

const accountAddress = (source: ConnectedMailSource | null, accountId: string | undefined): MailAddress | null =>
  source && accountId ? { accountId, source } : null

const isUuid = (value: string | null): value is string => Boolean(
  value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value),
)

type AgentCardComposeState = {
  agentCardFormValues?: unknown
  agentCardId?: unknown
}

const readAgentCardComposeState = (state: unknown): { composeId?: string; initialDraft?: MailComposeDraft } => {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return {}
  const candidate = state as AgentCardComposeState
  const values = candidate.agentCardFormValues
  const draftFields = values && typeof values === 'object' && !Array.isArray(values)
    ? Object.fromEntries(['bcc', 'body', 'cc', 'subject', 'to'].map((key) => [
      key,
      typeof (values as Record<string, unknown>)[key] === 'string'
        ? (values as Record<string, unknown>)[key]
        : '',
    ]))
    : null
  const initialDraft = reviveMailComposeDraft(draftFields)
  const composeId = typeof candidate.agentCardId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(candidate.agentCardId)
    ? candidate.agentCardId
    : undefined
  return initialDraft ? { composeId, initialDraft } : {}
}

export const ConnectedMailPage = () => {
  const { t } = useTranslation('mailConnections')
  const { t: commonT } = useTranslation('common')
  const [pageSize, setPageSize] = usePageSizePreference('connected-mail')
  const { accountId, source: rawSource, threadId } = useParams<{
    accountId: string; source: string; threadId: string
  }>()
  const source = sourceOf(rawSource)
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const openMailSettings = useOpenMailSettings()
  const routeLocation = useLocation()
  const layout = useNavigationLayout()
  const [searchParams, setSearchParams] = useSearchParams()
  const baseAddress = accountAddress(source, accountId)
  const folder = source === 'mailbox' ? searchParams.get('folder') ?? undefined : undefined
  const address = baseAddress ? { ...baseAddress, ...(folder ? { folder } : {}) } : null
  const accounts = useConnectedMailAccounts()
  const account = accounts.data?.find((item) => item.source === source && item.id === accountId)
  const isCompose = Boolean(address && routeLocation.pathname.endsWith('/compose'))
  const [filter, setFilter] = useTabParam('filter', MAIL_FILTERS, 'all')
  const replyThreadId = searchParams.get('threadId') ?? undefined
  const replyMessageId = searchParams.get('reply') ?? undefined
  const replyMode: MailReplyMode = searchParams.get('replyAll') === '1' ? 'all' : 'sender'
  const agentCardParam = searchParams.get('agentCard')
  const agentCardId = isUuid(agentCardParam) ? agentCardParam : undefined
  const agentCard = useAgentCard(agentCardId)
  const cardCompose = readAgentCardComposeState(routeLocation.state)
  const editDestination = address ? reviewUrlForMailPresentation({ ...address, mode: 'compose',
    threadId: agentCard.data?.mailCompose?.threadId }) : undefined
  const cardEditAction = agentCard.data?.actions.find((action) => action.key === 'edit')
  // The opaque card is an authorization-scoped recovery pointer. Both its
  // server-authored destination and current account must agree before either
  // restored values or transient router state can prefill this composer.
  const hasMatchingCardDestination = cardEditAction?.href === editDestination
  const cardReplyReference = hasMatchingCardDestination && agentCard.data?.mailCompose?.source === source
    && agentCard.data.mailCompose.accountId === accountId ? agentCard.data.mailCompose : undefined
  const resolvedCardDraft = agentCard.data?.resolution?.actionKey === 'edit'
    && hasMatchingCardDestination
    ? reviveMailComposeDraft(agentCard.data.resolution.values)
    : undefined
  const routedCardDraft = hasMatchingCardDestination && cardCompose.composeId === agentCardId
    ? cardCompose.initialDraft
    : undefined
  const composeId = searchParams.get('compose') ?? agentCardId ?? cardCompose.composeId
  const newCompose = searchParams.get('new') === '1'
  const gmailDraftId = searchParams.get('draftId') ?? undefined
  const accountIdentity = `${source ?? ''}:${accountId ?? ''}:${folder ?? 'INBOX'}`
  const [searchState, setSearchState] = useState({ draft: '', identity: '', query: '' })
  // Search phrases are provider content, so they belong to this mounted mail
  // session only. The identity guard also ensures a prior account's phrase
  // cannot reach the next account during the route transition.
  const query = searchState.identity === accountIdentity ? searchState.query : ''
  const searchDraft = searchState.identity === accountIdentity ? searchState.draft : ''
  const listIdentity = `${accountIdentity}:${filter}:${query}:${pageSize}`
  const [cursorState, setCursorState] = useState<{ identity: string; values: string[] }>({ identity: '', values: [] })
  const cursors = cursorState.identity === listIdentity ? cursorState.values : []
  const cursor = cursors.at(-1)
  useEffect(() => {
    setCursorState((current) => current.identity === listIdentity
      ? current
      : { identity: listIdentity, values: [] })
  }, [listIdentity])
  const completeNewCompose = useCallback(() => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('new')
      return next
    }, { replace: true })
  }, [setSearchParams])
  const entitledAddress = account?.canRead ? address : null
  const threadQuery = useConnectedMailThreads(entitledAddress, {
    cursor, pageSize, query, unreadOnly: filter === 'unread',
  })
  const conversation = useConnectedMailConversation(entitledAddress, threadId ?? replyThreadId)
  const markRead = useMarkConnectedMailRead()
  const opened = useRef<string | null>(null)
  useEffect(() => {
    if (!entitledAddress || !threadId || isCompose || !conversation.data?.messages.length
      || conversation.data.id !== threadId) return
    if (threadQuery.data?.items.find((thread) => thread.id === threadId)?.unread === false) return
    const messageIds = conversation.data.messages.map((message) => message.id)
    const identity = JSON.stringify([
      entitledAddress.source, entitledAddress.accountId, entitledAddress.folder, threadId, messageIds,
    ])
    if (opened.current === identity) return
    opened.current = identity
    markRead.mutate({ address: entitledAddress, threadId, messageIds })
  }, [conversation.data, entitledAddress, isCompose, markRead, threadId, threadQuery.data])
  const readError = markRead.isError && markRead.variables && markRead.variables.threadId === threadId
    && markRead.variables.address.source === address?.source
    && markRead.variables.address.accountId === address?.accountId
    && markRead.variables.address.folder === address?.folder
    ? markRead.error instanceof ApiClientError && markRead.error.code === 'PROVIDER_FAILED'
      ? t('mail.markReadError') : formErrorMessage(markRead.error, t('mail.markReadError')) : undefined

  const threads = threadQuery.data?.items ?? []
  const replyTo = conversation.data?.messages.find((message) => message.id === replyMessageId)
  // A read that fails because the sign-in expired marks the account on the
  // server; reading the account again is what lets the page say "Reconnect"
  // instead of a bare failure.
  const refetchAccounts = accounts.refetch
  useEffect(() => {
    if (threadQuery.isError) void refetchAccounts()
  }, [refetchAccounts, threadQuery.isError])

  const setCursors = (update: (current: string[]) => string[]) => setCursorState((current) => ({
    identity: listIdentity,
    values: update(current.identity === listIdentity ? current.values : []),
  }))
  const updateSearchDraft = (draft: string) => setSearchState((current) => ({
    draft,
    identity: accountIdentity,
    query: current.identity === accountIdentity ? current.query : '',
  }))
  const applySearch = () => setSearchState((current) => {
    const draft = current.identity === accountIdentity ? current.draft.trim() : ''
    return { draft, identity: accountIdentity, query: draft }
  })
  const clearSearch = () => setSearchState({ draft: '', identity: accountIdentity, query: '' })

  const closeCompose = () => navigation?.performRouteBack()

  if (!address) return <ConnectedMailAccounts />
  if (isCompose && agentCardId && agentCard.isFetching && !resolvedCardDraft) return (
    <section className="px-[var(--page-gutter)] py-6"><p className="text-sm text-[color:var(--tx2)]">{t('mail.draftLoading')}</p></section>
  )
  if (isCompose && agentCardId && (!resolvedCardDraft || agentCard.isError)) return (
    <section className="px-[var(--page-gutter)] py-6"><p aria-live="polite" className="text-sm text-[color:var(--danger)]">{t('mail.draftGone')}</p></section>
  )
  if (isCompose && account && !account.canCompose) return (
    <div className="flex h-full flex-col">
      <ScreenHeader backLabel={t('mail.back')} onBack={closeCompose} title={t('mail.compose')} />
      <MailboxProblemPanel
        message={t('mail.draftUnavailable')}
        primary={{ label: t('mail.openSettings'), onPress: () => openMailSettings(account) }}
      />
    </div>
  )
  if (isCompose && account && agentCardId) return (
    <ConnectedMailComposeDialog
      account={account}
      address={address}
      composeId={composeId}
      gmailDraftId={gmailDraftId}
      initialDraft={resolvedCardDraft ?? routedCardDraft}
      onClose={closeCompose}
      onNewComposeReady={completeNewCompose}
      onOpenSettings={() => openMailSettings(account)}
      onSent={closeCompose}
      onStartNewEmail={(id) => navigate(`${mailPath(address)}/compose?compose=${id}&new=1${address.folder ? `&folder=${encodeURIComponent(address.folder)}` : ''}`)}
      open
      replyTo={replyTo}
      replyMode={replyMode}
      replyReference={cardReplyReference}
    />
  )
  if (isCompose && account) return (
    <div className="flex h-full flex-col">
      <ScreenHeader backLabel={t('mail.back')} onBack={closeCompose} title={t('mail.compose')} />
      <ConnectedMailCompose
        account={account}
        address={address}
        composeId={composeId}
        gmailDraftId={gmailDraftId}
        initialDraft={resolvedCardDraft ?? routedCardDraft}
        newCompose={newCompose}
        onNewComposeReady={completeNewCompose}
        key={`${composeId ?? 'default'}:${gmailDraftId ?? replyMessageId ?? 'new'}:${replyMode}`}
        onOpenSettings={() => openMailSettings(account)}
        onSent={closeCompose}
        onStartNewEmail={(id) => navigate(`${mailPath(address)}/compose?compose=${id}&new=1${address.folder ? `&folder=${encodeURIComponent(address.folder)}` : ''}`)}
        replyTo={replyTo}
        replyMode={replyMode}
        replyReference={cardReplyReference}
      />
    </div>
  )

  const single = layout === 'single'
  // What stands where mail would be while it cannot be read. New email is not
  // offered beside it: there is nothing to write from until it is fixed.
  const problem = account ? mailboxProblem(account) : null
  const problemPanel = account && problem ? (
    <MailboxProblemPanel
      message={mailboxProblemSentence(problem, t)}
      primary={{ label: mailboxProblemAction(problem, t), onPress: () => openMailSettings(account) }}
    />
  ) : account && threadQuery.isError ? (
    <MailboxProblemPanel
      message={t('mail.loadMailboxError')}
      primary={{ label: t('mail.tryAgain'), onPress: () => void threadQuery.refetch() }}
      secondary={{ label: t('mail.checkMailboxSettings'), onPress: () => openMailSettings(account) }}
    />
  ) : null
  const compose = account?.canCompose && !problemPanel ? () => navigate(`${mailPath(address)}/compose${mailFolderSearch(address)}`) : undefined
  const refresh = problem ? undefined : () => { void accounts.refetch(); void threadQuery.refetch() }
  // A phone's bar: the list's two actions, and none over an open email, whose
  // own Reply is the action there.
  const headerActions: PageHeaderAction[] = threadId ? [] : [
    ...(refresh ? [{
      compact: true, icon: 'refresh' as const, id: 'refresh-mail', label: t('mail.refresh'), onSelect: refresh, priority: 2,
    }] : []),
    ...(compose ? [{ id: 'new-email', label: t('mail.newEmail'), onSelect: compose, primary: true, priority: 1 }] : []),
  ]
  const openThread = (id: string) => navigate(`${mailPath(address)}/threads/${encodeURIComponent(id)}${routeLocation.search}`)
  const reply = (message: ConnectedMailMessage, mode?: MailReplyMode) => navigate(mailReplyPath(address, message, mode))
  const emptyLabel = query ? t('mail.emptySearch') : filter === 'unread' ? t('mail.emptyUnread') : t('mail.emptyAll')
  const list = account ? (
    <aside className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-testid="connected-mail-thread-list">
      <MailboxListHeader
        account={account}
        filter={filter}
        onCompose={compose}
        onFilter={setFilter}
        onRefresh={refresh}
        search={problem ? undefined : {
          draft: searchDraft, onApply: applySearch, onChange: updateSearchDraft, onClear: clearSearch,
        }}
        titleTag={single ? null : threadId && !problemPanel ? 'div' : 'h1'}
      />
      {/* Beside the reader the problem is said once, in the reader's lane; on
          a phone the list is the only lane, so it says it there. */}
      {problemPanel ? (single ? problemPanel : null) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden"><QueryState
          className="px-4 py-8"
          emptyLabel={emptyLabel}
          errorLabel={t('mail.loadMailboxError')}
          isEmpty={threads.length === 0}
          loadingLabel={t('mail.loadingMail')}
          query={threadQuery}
        >
          {() => (
            <MailboxThreadList
              ariaLabel={t('mail.conversations')}
              onSelect={openThread}
              selectedId={threadId}
              threads={threads.map(asMailboxThread)}
            />
          )}
        </QueryState></div>
      )}
      {!problemPanel ? <div className="shrink-0 px-3"><PaginationFooter compact
          canNext={Boolean(threadQuery.data?.nextCursor) && !threadQuery.isFetching}
          canPrevious={cursors.length > 0}
          label={commonT('pagination.onPage', { count: threads.length })}
          onPageChange={(nextPage) => {
            if (nextPage < cursors.length) { setCursors((current) => current.slice(0, -1)); return }
            const next = threadQuery.data?.nextCursor
            if (next) setCursors((current) => [...current, next])
          }}
          onPageSizeChange={setPageSize}
          page={cursors.length}
          pageCount={cursors.length + (threadQuery.data?.nextCursor ? 2 : 1)}
          pageSize={pageSize}
        /></div> : null}
    </aside>
  ) : null
  // "Select an email" only beside a list that has one to select.
  const reader = problemPanel ?? (threadId ? (
    <QueryState
      className="px-4 py-8"
      errorLabel={t('mail.loadConversationError')}
      loadingLabel={t('mail.loadingConversation')}
      query={conversation}
    >
      {() => conversation.data
        ? <MailReader scopeKey={JSON.stringify([accountIdentity, conversation.data.id])}
          conversation={conversation.data} heading={single ? 'h2' : 'h1'}
          onReply={reply} ownAddress={account?.address} readError={readError} />
        : null}
    </QueryState>
  ) : threads.length > 0 ? (
    <p className="flex items-center justify-center px-4 text-sm text-[color:var(--tx3)]">{t('mail.selectConversation')}</p>
  ) : <div />)
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader
        actions={headerActions}
        backLabel={t('mail.back')}
        leading={account
          ? <MailProviderMark address={account.address} labelled size={20} source={account.source} />
          : undefined}
        onBack={layout === 'single' && threadId ? () => navigation?.performRouteBack() : undefined}
        // Beside the sidebar the list's own header names the mailbox, as the
        // Inbox's does; the bar is drawn on a phone and while there is no
        // mailbox to name.
        singleLayoutOnly={Boolean(account)}
        title={account?.label ?? t('mail.mail')}
      />
      {/* Pending is never empty, and an id that resolves to nothing is never a
          working workspace: until the account list settles the thread query is
          disabled, so the list would otherwise read "No emails" on every cold
          load, and an unknown or foreign id would render the full mail surface
          under a title that loaded forever. */}
      {accounts.isLoading
        ? <section className="px-[var(--page-gutter)] py-6"><p className="text-sm text-[color:var(--tx2)]">{t('mail.loadingAccounts')}</p></section>
        : accounts.isError && !account
          ? <MailAccountsUnreachable onRetry={() => void accounts.refetch()} />
          : !account
            ? <MailAccountMissing />
            : single && threadId
              ? reader
              : single
                ? <div className="flex min-h-0 flex-1 flex-col">{list}</div>
                : <MailboxWorkspace conversation={reader} conversationList={list} layout={layout} />}
    </div>
  )
}

/** The open email: its subject, then the conversation, scrolled as one. */
const MailReader = ({ scopeKey, conversation, heading: Heading, onReply, ownAddress, readError }: {
  scopeKey: string
  conversation: ConnectedMailConversation
  heading: 'h1' | 'h2'
  onReply: (message: ConnectedMailMessage, mode?: MailReplyMode) => void
  ownAddress?: string
  readError?: string
}) => {
  const { t } = useTranslation('mailConnections')
  return (
    <div className="flex min-h-0 min-w-0 flex-col overflow-y-auto px-[var(--page-gutter)] py-4">
      <Heading className="mb-4 text-lg font-semibold text-[color:var(--tx)]">
        {conversation.messages[0]?.subject || t('mail.noSubject')}
      </Heading>
      <FormError className="mb-4">{readError}</FormError>
      <ConnectedMailConversationView scopeKey={scopeKey} conversation={conversation}
        onReply={onReply} ownAddress={ownAddress} />
    </div>
  )
}

/** A transport failure is not an entitlement answer: saying "not available to
 *  you" for a dropped request would misreport why the surface is empty. */
const MailAccountsUnreachable = ({ onRetry }: { onRetry: () => void }) => {
  const { t } = useTranslation('mailConnections')
  return (
    <section className="px-[var(--page-gutter)] py-6">
      <p className="text-sm text-[color:var(--tx2)]">{t('mail.accountsError')}</p>
      <button className="mt-3 admin-button admin-button-secondary" onClick={onRetry} type="button">{t('mail.tryAgain')}</button>
    </section>
  )
}

/** An account this viewer is not entitled to reads the same as one that never
 *  existed, so the surface says neither which it was. */
const MailAccountMissing = () => {
  const navigate = useOpenRoute()
  const { t } = useTranslation('mailConnections')
  return (
    <section className="px-[var(--page-gutter)] py-6">
      <p className="text-sm text-[color:var(--tx2)]">{t('mail.accountMissing')}</p>
      <button className="mt-3 admin-button admin-button-secondary" onClick={() => navigate('/mail')} type="button">{t('mail.chooseAccount')}</button>
    </section>
  )
}
