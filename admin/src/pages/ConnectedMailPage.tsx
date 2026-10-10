import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { ConnectedMailAccountRecord, ConnectedMailMessage, ConnectedMailSource, ConnectedMailThreadSummary } from '@nessie/schemas'

import {
  ConnectedMailCompose,
  reviveMailComposeDraft,
  type MailComposeDraft,
} from '../components/features/connected-mail/ConnectedMailCompose'
import { ConnectedMailComposeDialog } from '../components/features/connected-mail/ConnectedMailComposeDialog'
import { useAgentCard } from '../facades/agent-cards/hooks'
import { ConnectedMailConversationView } from '../components/features/connected-mail/ConnectedMailConversation'
import { MailboxThreadList, MailboxWorkspace, type MailboxThreadSummary } from '../components/features/mailbox/MailboxWorkspace'
import { TabBar } from '../components/primitives/TabBar'
import { EmptyState } from '../components/shared/EmptyState'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { mailPath, type MailAddress, useConnectedMailAccounts, useConnectedMailConversation, useConnectedMailThreads } from '../facades/mail/hooks'
import { useOpenMailSettings } from '../components/features/connected-mail/useOpenMailSettings'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useTabParam } from '../navigation/useTabParam'

const PAGE_SIZES = [10, 25, 50, 100] as const
const MAIL_FILTERS = ['all', 'unread'] as const

const mailAccountError = (status: string, t: (key: string) => string): string =>
  status === 'needs_reauthorization' ? t('mail.needReconnect')
  : status === 'disabled' ? t('mail.accessOff')
  : t('mail.unavailable')

const mailStatusLabel = (status: string, t: (key: string) => string): string =>
  status === 'active' ? t('mail.statusActive')
  : status === 'needs_reauthorization' ? t('mail.statusReconnect')
  : status === 'disabled' ? t('mail.statusDisabled')
  : t('mail.unavailable')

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
  const { accountId, source: rawSource, threadId } = useParams<{
    accountId: string; source: string; threadId: string
  }>()
  const source = sourceOf(rawSource)
  const navigate = useNavigate()
  const navigation = usePhoneNavigation()
  const openMailSettings = useOpenMailSettings()
  const routeLocation = useLocation()
  const layout = useNavigationLayout()
  const [searchParams, setSearchParams] = useSearchParams()
  const address = accountAddress(source, accountId)
  const accounts = useConnectedMailAccounts()
  const account = accounts.data?.find((item) => item.source === source && item.id === accountId)
  const isCompose = Boolean(address && routeLocation.pathname.endsWith('/compose'))
  const [filter, setFilter] = useTabParam('filter', MAIL_FILTERS, 'all')
  const replyThreadId = searchParams.get('threadId') ?? undefined
  const replyMessageId = searchParams.get('reply') ?? undefined
  const agentCardParam = searchParams.get('agentCard')
  const agentCardId = isUuid(agentCardParam) ? agentCardParam : undefined
  const agentCard = useAgentCard(agentCardId)
  const cardCompose = readAgentCardComposeState(routeLocation.state)
  const editDestination = address ? `${mailPath(address)}/compose` : undefined
  const cardEditAction = agentCard.data?.actions.find((action) => action.key === 'edit')
  // The opaque card is an authorization-scoped recovery pointer. Both its
  // server-authored destination and current account must agree before either
  // restored values or transient router state can prefill this composer.
  const hasMatchingCardDestination = cardEditAction?.href === editDestination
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
  const requestedPageSize = Number(searchParams.get('pageSize') ?? '25')
  const pageSize = PAGE_SIZES.includes(requestedPageSize as typeof PAGE_SIZES[number]) ? requestedPageSize : 25
  const accountIdentity = `${source ?? ''}:${accountId ?? ''}`
  const [searchState, setSearchState] = useState({ draft: '', identity: '', query: '' })
  // Search phrases are provider content, so they belong to this mounted mail
  // session only. The identity guard also ensures a prior account's phrase
  // cannot reach the next account during the route transition.
  const query = searchState.identity === accountIdentity ? searchState.query : ''
  const searchDraft = searchState.identity === accountIdentity ? searchState.draft : ''
  const listIdentity = `${source ?? ''}:${accountId ?? ''}:${filter}:${query}:${pageSize}`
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
  const threads = threadQuery.data?.items ?? []
  const replyTo = conversation.data?.messages.find((message) => message.id === replyMessageId)

  const setState = (next: Record<string, string | null>) => setSearchParams((current) => {
    const updated = new URLSearchParams(current)
    for (const [key, value] of Object.entries(next)) value ? updated.set(key, value) : updated.delete(key)
    return updated
  }, { replace: true })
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
    const draft = current.identity === accountIdentity ? current.draft : ''
    return { draft, identity: accountIdentity, query: draft }
  })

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
      <MailUnavailable account={account} message={t('mail.draftUnavailable')} />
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
      onStartNewEmail={(id) => navigate(`${mailPath(address)}/compose?compose=${id}&new=1`)}
      open
      replyTo={replyTo}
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
        key={`${composeId ?? 'default'}:${gmailDraftId ?? replyMessageId ?? 'new'}`}
        onOpenSettings={() => openMailSettings(account)}
        onSent={closeCompose}
        onStartNewEmail={(id) => navigate(`${mailPath(address)}/compose?compose=${id}&new=1`)}
        replyTo={replyTo}
      />
    </div>
  )

  const unavailable = account && !account.canRead
  const headerActions: PageHeaderAction[] = [
    ...(account?.canCompose ? [{ id: 'new-email', label: t('mail.newEmail'), onSelect: () => navigate(`${mailPath(address)}/compose`), primary: true, priority: 1 }] : []),
    { id: 'refresh-mail', label: t('mail.refresh'), onSelect: () => { void accounts.refetch(); void threadQuery.refetch() }, priority: 2 },
  ]
  const openThread = (id: string) => navigate(`${mailPath(address)}/threads/${encodeURIComponent(id)}${routeLocation.search}`)
  const reply = (message: ConnectedMailMessage) => navigate(
    `${mailPath(address)}/compose?threadId=${encodeURIComponent(message.threadId)}&reply=${encodeURIComponent(message.id)}`,
  )
  const selectAccount = (value: string) => {
    const next = accounts.data?.find((item) => `${item.source}:${item.id}` === value)
    if (!next) return
    navigate({ pathname: mailPath({ accountId: next.id, source: next.source }), search: searchParams.toString() })
  }
  const list = (
    <aside className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden" data-testid="connected-mail-thread-list">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-48 flex-1 gap-1 text-xs text-[color:var(--tx2)]">{t('mail.mailAccount')}
          <select aria-label={t('mail.mailAccount')} className="admin-input" onChange={(event) => selectAccount(event.target.value)} value={`${source}:${accountId}`}>
            {(accounts.data ?? []).filter((item) => item.canRead).map((item) => <option key={`${item.source}:${item.id}`} value={`${item.source}:${item.id}`}>{item.label} · {item.address}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-[color:var(--tx2)]">{t('mail.itemsPerPage')}
          <select aria-label={t('mail.itemsPerPage')} className="admin-input" onChange={(event) => setState({ pageSize: event.target.value === '25' ? null : event.target.value })} value={String(pageSize)}>
            {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
      </div>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); applySearch() }}>
        <input aria-label={t('mail.search')} className="admin-input min-w-0 flex-1" onChange={(event) => updateSearchDraft(event.target.value)} placeholder={t('mail.search')} value={searchDraft} />
        <button className="admin-button admin-button-secondary" type="submit">{t('mail.searchAction')}</button>
      </form>
      <TabBar ariaLabel={t('mail.filter')} fullWidth items={[{ label: t('mail.all'), value: 'all' }, { label: t('mail.unread'), value: 'unread' }]} onChange={setFilter} role="radiogroup" size="sm" value={filter} />
      <QueryState emptyLabel={t('mail.noMatches')} errorLabel={t('mail.loadMailboxError')} isEmpty={threads.length === 0} loadingLabel={t('mail.loadingMail')} query={threadQuery}>
        {() => <MailboxThreadList ariaLabel={t('mail.conversations')} onSelect={openThread} selectedId={threadId} threads={threads.map(asMailboxThread)} />}
      </QueryState>
      {threadQuery.isError && account ? <button className="self-start text-xs font-semibold text-[color:var(--accent)]" onClick={() => openMailSettings(account)} type="button">{t('mail.checkMailboxSettings')}</button> : null}
      <MailPaging
        canPrevious={cursors.length > 0}
        next={() => {
          const next = threadQuery.data?.nextCursor
          if (next) setCursors((current) => [...current, next])
        }}
        page={threadQuery.data}
        previous={() => setCursors((current) => current.slice(0, -1))}
      />
    </aside>
  )
  const reader = (
    <QueryState emptyLabel={t('mail.selectConversation')} errorLabel={t('mail.loadConversationError')} isEmpty={!threadId || !conversation.data} loadingLabel={t('mail.loadingConversation')} query={conversation}>
      {() => <ConnectedMailConversationView conversation={conversation.data!} onReply={reply} />}
    </QueryState>
  )
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader
        actions={headerActions}
        backLabel={t('mail.back')}
        onBack={layout === 'single' && threadId ? () => navigation?.performRouteBack() : undefined}
        subtitle={account
          ? `${account.label} · ${account.address}`
          : accounts.isLoading ? t('mail.loadingAccount') : t('mail.accountUnavailable')}
        title={t('mail.mail')}
      />
      {/* Pending is never empty, and an id that resolves to nothing is never a
          working workspace: until the account list settles the thread query is
          disabled, so the list would otherwise read "No matching conversations"
          on every cold load, and an unknown or foreign id would render the full
          mail surface under a subtitle that loaded forever. */}
      {accounts.isLoading
        ? <section className="px-[var(--page-gutter)] py-6"><p className="text-sm text-[color:var(--tx2)]">{t('mail.loadingAccounts')}</p></section>
        : accounts.isError && !account
          ? <MailAccountsUnreachable onRetry={() => void accounts.refetch()} />
          : !account
            ? <MailAccountMissing />
            : unavailable
              ? <MailUnavailable account={account} />
              : layout === 'single' && threadId
                ? reader
                : layout === 'single'
                  ? <div className="flex min-h-0 flex-1 flex-col px-[var(--page-gutter)] pb-6">{list}</div>
                  : <MailboxWorkspace conversation={reader} conversationList={list} layout={layout} />}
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
  const navigate = useNavigate()
  const { t } = useTranslation('mailConnections')
  return (
    <section className="px-[var(--page-gutter)] py-6">
      <p className="text-sm text-[color:var(--tx2)]">{t('mail.accountMissing')}</p>
      <button className="mt-3 admin-button admin-button-secondary" onClick={() => navigate('/mail')} type="button">{t('mail.chooseAccount')}</button>
    </section>
  )
}

const MailUnavailable = ({ account, message }: {
  account: { id: string; scope: 'personal' | 'shared'; source: ConnectedMailSource; status: string }
  message?: string
}) => {
  const { t } = useTranslation('mailConnections')
  const openMailSettings = useOpenMailSettings()
  return <section className="px-[var(--page-gutter)] py-6"><p className="text-sm text-[color:var(--tx2)]">{message ?? mailAccountError(account.status, t)}</p><button className="mt-3 admin-button admin-button-secondary" onClick={() => openMailSettings(account)} type="button">{t('mail.openSettings')}</button></section>
}

/**
 * The mailbox chooser, and — with nothing connected — the one sentence that
 * tells a mailbox read as yourself apart from a channel the team shares, with
 * the doorway to connecting one.
 */
const ConnectedMailAccounts = () => {
  const { t } = useTranslation('mailConnections')
  const accounts = useConnectedMailAccounts()
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader title={t('mail.mail')} />
      <QueryState errorLabel={t('mail.loadAccountsError')} loadingLabel={t('mail.loadingAccounts')} query={accounts}>
        {() => (accounts.data?.length ?? 0) === 0 ? (
          <div className="px-[var(--page-gutter)] py-5">
            <EmptyState
              action={(
                <Link className="admin-button admin-button-primary admin-button-compact" to="/settings/accounts">
                  {t('mail.connectOwn')}
                </Link>
              )}
            >
              {t('mail.noAccounts')}
            </EmptyState>
          </div>
        ) : (
          <ul className="divide-y divide-[color:var(--sep)] px-[var(--page-gutter)]">
            {accounts.data?.map((account) => <ConnectedMailAccountRow account={account} key={`${account.source}:${account.id}`} />)}
          </ul>
        )}
      </QueryState>
    </div>
  )
}

const ConnectedMailAccountRow = ({ account }: { account: ConnectedMailAccountRecord }) => {
  const { t } = useTranslation('mailConnections')
  const navigate = useNavigate()
  const openMailSettings = useOpenMailSettings()
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div><p className="font-medium text-[color:var(--tx)]">{account.label}</p><p className="text-sm text-[color:var(--tx2)]">{account.address} · {t(account.scope === 'personal' ? 'mail.scopePersonal' : 'mail.scopeShared')} · {mailStatusLabel(account.status, t)}</p>{!account.canRead ? <p className="mt-1 text-sm text-[color:var(--tx2)]">{mailAccountError(account.status, t)}</p> : null}</div>
      {account.canRead ? <button className="admin-button admin-button-secondary" onClick={() => navigate(mailPath({ accountId: account.id, source: account.source }))} type="button">{t('mail.openMail')}</button> : <button className="admin-button admin-button-secondary" onClick={() => openMailSettings(account)} type="button">{t('mail.openSettings')}</button>}
    </li>
  )
}

const MailPaging = ({ canPrevious, next, page, previous }: {
  canPrevious: boolean
  next: () => void
  page: { estimate?: number; nextCursor?: string; previousCursor?: string } | undefined
  previous: () => void
}) => {
  const { t } = useTranslation('mailConnections')
  return (
  <div className="flex items-center justify-between gap-2 text-xs text-[color:var(--tx3)]">
    <span>{page?.estimate !== undefined ? t('mail.aboutResults', { count: page.estimate }) : t('mail.providerResults')}</span>
    <span className="flex gap-2"><button className="admin-button admin-button-secondary admin-button-compact" disabled={!canPrevious} onClick={previous} type="button">{t('mail.previous')}</button><button className="admin-button admin-button-secondary admin-button-compact" disabled={!page?.nextCursor} onClick={next} type="button">{t('mail.next')}</button></span>
  </div>
  )
}
