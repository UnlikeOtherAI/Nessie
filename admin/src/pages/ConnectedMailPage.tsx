import { Skeleton } from '../components/primitives/Skeleton'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useRedirect } from '../navigation/redirect'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import type {
  ConnectedMailAccountRecord,
  ConnectedMailConversation,
  ConnectedMailMessage,
  ConnectedMailOrganiseAction,
  ConnectedMailSource,
  ConnectedMailThreadFilter,
  ConnectedMailThreadSummary,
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
import { ConnectedMailHelpRail } from '../components/features/connected-mail/ConnectedMailHelpRail'
import {
  CreateTicketFromMailDialog,
  type FinanceBridgeTarget,
  SendMailToFinanceDialog,
  ShareMailInChannelDialog,
} from '../components/features/connected-mail/MailBridgeDialogs'
import {
  SaveMailAttachmentToDocsDialog,
  type SaveToDocsTarget,
} from '../components/features/connected-mail/SaveMailAttachmentToDocsDialog'
import { useMailboxKeyboardShortcuts } from '../components/features/connected-mail/useMailboxKeyboardShortcuts'
import { useAgentCard } from '../facades/agent-cards/hooks'
import { ConnectedMailConversationView } from '../components/features/connected-mail/ConnectedMailConversation'
import { MailboxListHeader } from '../components/features/connected-mail/MailboxListHeader'
import { MailboxProblemPanel } from '../components/features/connected-mail/MailboxProblemPanel'
import {
  mailboxProblem, mailboxProblemAction, mailboxProblemSentence,
} from '../facades/mail/mailbox-problem'
import {
  type MailboxQuickAction,
  MailboxThreadList,
  MailboxWorkspace,
  type MailboxThreadSummary,
} from '../components/features/mailbox/MailboxWorkspace'
import { MailProviderMark } from '../components/shared/MailProviderMark'
import type { PageHeaderAction } from '../components/shared/ResponsivePageHeader'
import { HelpRailLayout, useHelpRail } from '../components/shared/HelpRail'
import { Dialog } from '../components/shared/Dialog'
import { QueryState } from '../components/shared/QueryState'
import { FormError } from '../components/shared/FormActions'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  mailFolderSearch,
  mailForwardPath,
  mailPath,
  mailReplyPath,
  type MailAddress,
  useConnectedMailAccounts,
  useConnectedMailConversation,
  useConnectedMailFolders,
  useConnectedMailThreads,
  useConnectedMailUnifiedThreads,
  useOrganiseConnectedMailThreads,
} from '../facades/mail/hooks'
import { useMarkConnectedMailRead } from '../facades/mail/read-state'
import { formErrorMessage } from '../facades/forms/form-errors'
import { useOpenMailSettings } from '../components/shared/useOpenMailSettings'
import { useOpenPrograms } from '../components/features/paired-agents/MailAiAppsDoorway'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useTabParam } from '../navigation/useTabParam'
import { usePageSizePreference } from '../facades/pagination/usePageSizePreference'
import { PaginationFooter } from '../components/shared/PaginationFooter'

const MAIL_FILTERS = ['all', 'unread', 'flagged', 'files'] as const

const sourceOf = (value: string | undefined): ConnectedMailSource | null =>
  value === 'gmail' || value === 'mailbox' || value === 'microsoft' ? value : null

const asMailboxThread = (
  thread: ConnectedMailThreadSummary,
  showAccountBadge = false,
): MailboxThreadSummary => ({
  ...(showAccountBadge && thread.accountRef
    ? { accountBadge: thread.accountRef.label || thread.accountRef.address, accountScope: thread.accountRef.scope }
    : {}),
  awaitingApproval: false,
  flagged: thread.flagged,
  forwarded: thread.forwarded,
  hasAttachments: thread.hasAttachments,
  hasBounce: false,
  id: thread.id,
  lastMessageAt: thread.receivedAt ?? new Date(0).toISOString(),
  messageCount: thread.messageCount,
  participants: thread.from ? [thread.from] : [],
  replied: thread.replied,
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

type StructuredSearchState = {
  from: string
  open: boolean
  since: string
  subject: string
  to: string
}

const EMPTY_STRUCTURED_SEARCH: StructuredSearchState = {
  from: '',
  open: false,
  since: '',
  subject: '',
  to: '',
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
  const redirect = useRedirect()
  const navigation = usePhoneNavigation()
  const openMailSettings = useOpenMailSettings()
  const openPrograms = useOpenPrograms()
  const routeLocation = useLocation()
  const layout = useNavigationLayout()
  const help = useHelpRail('connected-mail')
  const [searchParams, setSearchParams] = useSearchParams()

  const isLegacyMailRoute = routeLocation.pathname === '/mail' || routeLocation.pathname.startsWith('/mail/')
  useEffect(() => {
    if (!isLegacyMailRoute) return
    const nextPath = routeLocation.pathname === '/mail'
      ? '/channels/inbox'
      : `/channels/inbox${routeLocation.pathname}`
    redirect({ hash: routeLocation.hash, pathname: nextPath, search: routeLocation.search })
  }, [isLegacyMailRoute, redirect, routeLocation.hash, routeLocation.pathname, routeLocation.search])

  const isAllInboxes = routeLocation.pathname === '/channels/inbox/all'
  const baseAddress = accountAddress(source, accountId)
  const folder = searchParams.get('folder') ?? undefined
  const address = baseAddress ? { ...baseAddress, ...(folder ? { folder } : {}) } : null
  const accounts = useConnectedMailAccounts()
  const account = accounts.data?.find((item) => item.source === source && item.id === accountId)
  const isCompose = Boolean(address && routeLocation.pathname.endsWith('/compose'))
  const [filter, setFilter] = useTabParam<ConnectedMailThreadFilter>('filter', MAIL_FILTERS, 'all')
  const replyThreadId = searchParams.get('threadId') ?? undefined
  const replyMessageId = searchParams.get('reply') ?? undefined
  const forwardMessageId = searchParams.get('forward') ?? undefined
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

  const accountIdentity = isAllInboxes
    ? 'all-inboxes'
    : `${source ?? ''}:${accountId ?? ''}:${folder ?? 'INBOX'}`
  const [searchState, setSearchState] = useState({ draft: '', identity: '', query: '' })
  const [structuredDraft, setStructuredDraft] = useState<StructuredSearchState>(EMPTY_STRUCTURED_SEARCH)
  const [structuredApplied, setStructuredApplied] = useState<Omit<StructuredSearchState, 'open'>>({
    from: '',
    since: '',
    subject: '',
    to: '',
  })
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setStructuredDraft(EMPTY_STRUCTURED_SEARCH)
    setStructuredApplied({ from: '', since: '', subject: '', to: '' })
  }, [accountIdentity])

  // Search phrases are provider content, so they belong to this mounted mail
  // session only. The identity guard also ensures a prior account's phrase
  // cannot reach the next account during the route transition.
  const query = searchState.identity === accountIdentity ? searchState.query : ''
  const searchDraft = searchState.identity === accountIdentity ? searchState.draft : ''
  const listIdentity = `${accountIdentity}:${filter}:${query}:${structuredApplied.from}:${structuredApplied.to}:${structuredApplied.subject}:${structuredApplied.since}:${pageSize}`
  const [cursorState, setCursorState] = useState<{ identity: string; values: string[] }>({ identity: '', values: [] })
  const cursors = cursorState.identity === listIdentity ? cursorState.values : []
  const cursor = cursors.at(-1)
  useEffect(() => {
    setCursorState((current) => current.identity === listIdentity
      ? current
      : { identity: listIdentity, values: [] })
  }, [listIdentity])

  const [selectedUnifiedThread, setSelectedUnifiedThread] = useState<{
    address: MailAddress
    threadId: string
  } | null>(null)
  const [selectedThreadIds, setSelectedThreadIds] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    setSelectedThreadIds(new Set())
  }, [listIdentity])

  const completeNewCompose = useCallback(() => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('new')
      return next
    }, { replace: true })
  }, [setSearchParams])

  const entitledAddress = account?.canRead ? address : null
  const threadQuery = useConnectedMailThreads(isAllInboxes ? null : entitledAddress, {
    cursor,
    filter,
    from: structuredApplied.from || undefined,
    pageSize,
    query,
    since: structuredApplied.since ? new Date(`${structuredApplied.since}T00:00:00Z`).toISOString() : undefined,
    subject: structuredApplied.subject || undefined,
    to: structuredApplied.to || undefined,
    unreadOnly: filter === 'unread',
  })
  const unifiedQuery = useConnectedMailUnifiedThreads(
    {
      cursor,
      filter,
      from: structuredApplied.from || undefined,
      pageSize,
      query,
      since: structuredApplied.since ? new Date(`${structuredApplied.since}T00:00:00Z`).toISOString() : undefined,
      subject: structuredApplied.subject || undefined,
      to: structuredApplied.to || undefined,
    },
    isAllInboxes && (accounts.data?.some((item) => item.canRead) ?? false),
  )

  const activeThreadListQuery = isAllInboxes ? unifiedQuery : threadQuery
  const threads = useMemo(
    () => activeThreadListQuery.data?.items ?? [],
    [activeThreadListQuery.data?.items],
  )
  const activeThreadId = isAllInboxes ? selectedUnifiedThread?.threadId : threadId
  const effectiveAddress = isAllInboxes
    ? selectedUnifiedThread?.address ?? null
    : address
  const effectiveAccount: ConnectedMailAccountRecord | undefined = useMemo(() => {
    if (!isAllInboxes) return account
    if (selectedUnifiedThread) {
      return accounts.data?.find(
        (item) =>
          item.source === selectedUnifiedThread.address.source
          && item.id === selectedUnifiedThread.address.accountId,
      )
    }
    return accounts.data?.find((item) => item.canCompose && item.status === 'active')
      ?? accounts.data?.find((item) => item.canRead)
  }, [account, accounts.data, isAllInboxes, selectedUnifiedThread])

  const conversationAddress = effectiveAccount?.canRead ? effectiveAddress : null
  const conversation = useConnectedMailConversation(
    conversationAddress,
    activeThreadId ?? replyThreadId,
  )
  const markRead = useMarkConnectedMailRead()
  const organise = useOrganiseConnectedMailThreads()

  const [saveToDocsTarget, setSaveToDocsTarget] = useState<SaveToDocsTarget | null>(null)
  const [financeTarget, setFinanceTarget] = useState<FinanceBridgeTarget | null>(null)
  const [createTicketOpen, setCreateTicketOpen] = useState(false)
  const [shareChannelOpen, setShareChannelOpen] = useState(false)
  const [moveDialogOpen, setMoveDialogOpen] = useState(false)
  const [moveTargetIds, setMoveTargetIds] = useState<string[]>([])
  const [moveFolderId, setMoveFolderId] = useState('')

  const foldersQuery = useConnectedMailFolders(effectiveAddress, moveDialogOpen)
  const movableFolders = useMemo(
    () => (foldersQuery.data ?? []).filter((entry) => entry.selectable !== false),
    [foldersQuery.data],
  )
  useEffect(() => {
    if (!moveDialogOpen || moveFolderId || movableFolders.length === 0) return
    setMoveFolderId(movableFolders[0]!.id)
  }, [movableFolders, moveDialogOpen, moveFolderId])

  const opened = useRef<string | null>(null)
  useEffect(() => {
    if (!conversationAddress || !activeThreadId || isCompose || !conversation.data?.messages.length
      || conversation.data.id !== activeThreadId) return
    if (threads.find((thread) => thread.id === activeThreadId)?.unread === false) return
    const messageIds = conversation.data.messages.map((message) => message.id)
    const identity = JSON.stringify([
      conversationAddress.source, conversationAddress.accountId, conversationAddress.folder, activeThreadId, messageIds,
    ])
    if (opened.current === identity) return
    opened.current = identity
    markRead.mutate({ address: conversationAddress, messageIds, threadId: activeThreadId })
  }, [conversation.data, conversationAddress, isCompose, activeThreadId, markRead, threads])

  const readError = markRead.isError && markRead.variables && markRead.variables.threadId === activeThreadId
    && markRead.variables.address.source === effectiveAddress?.source
    && markRead.variables.address.accountId === effectiveAddress?.accountId
    && markRead.variables.address.folder === effectiveAddress?.folder
    ? markRead.error instanceof ApiClientError && markRead.error.code === 'PROVIDER_FAILED'
      ? t('mail.markReadError') : formErrorMessage(markRead.error, t('mail.markReadError')) : undefined

  const activeThreadSummary = useMemo(
    () => threads.find((item) => item.id === activeThreadId),
    [activeThreadId, threads],
  )
  const replyTo = conversation.data?.messages.find((message) => message.id === (replyMessageId ?? forwardMessageId))
  const latestMessage = conversation.data?.messages[conversation.data.messages.length - 1]

  // A read that fails because the sign-in expired marks the account on the
  // server; reading the account again is what lets the page say "Reconnect"
  // instead of a bare failure.
  const refetchAccounts = accounts.refetch
  useEffect(() => {
    if (threadQuery.isError || unifiedQuery.isError) void refetchAccounts()
  }, [refetchAccounts, threadQuery.isError, unifiedQuery.isError])

  const setCursors = (update: (current: string[]) => string[]) => setCursorState((current) => ({
    identity: listIdentity,
    values: update(current.identity === listIdentity ? current.values : []),
  }))
  const updateSearchDraft = (draft: string) => setSearchState((current) => ({
    draft,
    identity: accountIdentity,
    query: current.identity === accountIdentity ? current.query : '',
  }))
  const applySearch = () => {
    setSearchState((current) => {
      const draft = current.identity === accountIdentity ? current.draft.trim() : ''
      return { draft, identity: accountIdentity, query: draft }
    })
    setStructuredApplied({
      from: structuredDraft.from.trim(),
      since: structuredDraft.since,
      subject: structuredDraft.subject.trim(),
      to: structuredDraft.to.trim(),
    })
  }
  const clearSearch = () => {
    setSearchState({ draft: '', identity: accountIdentity, query: '' })
    setStructuredDraft((current) => ({ ...EMPTY_STRUCTURED_SEARCH, open: current.open }))
    setStructuredApplied({ from: '', since: '', subject: '', to: '' })
  }

  const closeCompose = () => navigation?.performRouteBack()

  const toggleThreadSelection = (id: string) => {
    setSelectedThreadIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    setSelectedThreadIds((current) => {
      if (current.size >= threads.length && threads.length > 0) return new Set()
      return new Set(threads.map((item) => item.id))
    })
  }

  const runOrganiseFor = (
    targetAddress: MailAddress | null,
    ids: string[],
    action: Exclude<ConnectedMailOrganiseAction, 'move' | 'labels'>,
  ) => {
    if (!targetAddress || ids.length === 0) return
    organise.mutate(
      { address: targetAddress, input: { action, folder: targetAddress.folder, threadIds: ids } },
      {
        onSuccess: () => {
          setSelectedThreadIds((current) => {
            if (current.size === 0) return current
            const next = new Set(current)
            ids.forEach((id) => next.delete(id))
            return next
          })
          if (action === 'archive' || action === 'trash') {
            if (isAllInboxes && selectedUnifiedThread && ids.includes(selectedUnifiedThread.threadId)) {
              setSelectedUnifiedThread(null)
            } else if (threadId && ids.includes(threadId) && address) {
              navigate(`${mailPath(address)}${mailFolderSearch(address)}`)
            }
          }
        },
      },
    )
  }

  const runBulkOrganise = (action: Exclude<ConnectedMailOrganiseAction, 'move' | 'labels'>) => {
    const ids = [...selectedThreadIds]
    if (ids.length === 0) return
    if (!isAllInboxes) {
      runOrganiseFor(address, ids, action)
      return
    }
    const byAccount = new Map<string, { address: MailAddress; ids: string[] }>()
    for (const id of ids) {
      const row = threads.find((item) => item.id === id)
      const ref = row?.accountRef
      if (!ref) continue
      const key = `${ref.source}:${ref.accountId}`
      const bucket = byAccount.get(key) ?? {
        address: { accountId: ref.accountId, folder: row.folder, source: ref.source },
        ids: [],
      }
      bucket.ids.push(id)
      byAccount.set(key, bucket)
    }
    for (const entry of byAccount.values()) {
      runOrganiseFor(entry.address, entry.ids, action)
    }
  }

  const openThread = (id: string) => {
    if (isAllInboxes) {
      const row = threads.find((item) => item.id === id)
      if (!row?.accountRef) return
      const targetAddress: MailAddress = {
        accountId: row.accountRef.accountId,
        ...(row.folder ? { folder: row.folder } : {}),
        source: row.accountRef.source,
      }
      if (layout === 'single') {
        navigate(`${mailPath(targetAddress)}/threads/${encodeURIComponent(id)}${mailFolderSearch(targetAddress)}`)
        return
      }
      setSelectedUnifiedThread({ address: targetAddress, threadId: id })
      return
    }
    if (!address) return
    navigate(`${mailPath(address)}/threads/${encodeURIComponent(id)}${routeLocation.search}`)
  }

  const reply = (message: ConnectedMailMessage, mode?: MailReplyMode) => {
    if (address) {
      navigate(mailReplyPath(address, message, mode, activeThreadId))
      return
    }
    if (effectiveAddress) {
      navigate(mailReplyPath(effectiveAddress, message, mode, activeThreadId))
    }
  }

  const forward = (message: ConnectedMailMessage) => {
    if (!effectiveAddress) return
    navigate(mailForwardPath(effectiveAddress, message, activeThreadId))
  }

  const moveThreadStep = (direction: -1 | 1) => {
    if (threads.length === 0) return
    const currentIndex = activeThreadId ? threads.findIndex((item) => item.id === activeThreadId) : -1
    const nextIndex = currentIndex === -1
      ? (direction > 0 ? 0 : threads.length - 1)
      : Math.max(0, Math.min(threads.length - 1, currentIndex + direction))
    const next = threads[nextIndex]
    if (next) openThread(next.id)
  }

  const composeAddress = effectiveAddress
    ?? (accounts.data?.find((item) => item.canCompose)
      ? {
          accountId: accounts.data.find((item) => item.canCompose)!.id,
          source: accounts.data.find((item) => item.canCompose)!.source,
        }
      : null)

  useMailboxKeyboardShortcuts({
    enabled: !isLegacyMailRoute && !isCompose && !moveDialogOpen && !createTicketOpen && !shareChannelOpen && !saveToDocsTarget && !financeTarget,
    onArchive: () => {
      if (selectedThreadIds.size > 0) runBulkOrganise('archive')
      else if (activeThreadId && effectiveAddress) runOrganiseFor(effectiveAddress, [activeThreadId], 'archive')
    },
    onCompose: () => {
      if (composeAddress && (effectiveAccount?.canCompose ?? true)) {
        navigate(`${mailPath(composeAddress)}/compose${mailFolderSearch(composeAddress)}`)
      }
    },
    onFlag: () => {
      if (selectedThreadIds.size > 0) runBulkOrganise('flag')
      else if (activeThreadId && effectiveAddress) {
        runOrganiseFor(effectiveAddress, [activeThreadId], activeThreadSummary?.flagged ? 'unflag' : 'flag')
      }
    },
    onFocusSearch: () => searchInputRef.current?.focus(),
    onForward: () => {
      if (latestMessage) forward(latestMessage)
    },
    onMoveThread: moveThreadStep,
    onReply: () => {
      if (latestMessage) reply(latestMessage)
    },
    onReplyAll: () => {
      if (latestMessage) reply(latestMessage, 'all')
    },
    onToggleUnread: () => {
      if (selectedThreadIds.size > 0) runBulkOrganise('mark_unread')
      else if (activeThreadId && effectiveAddress) {
        runOrganiseFor(effectiveAddress, [activeThreadId], activeThreadSummary?.unread ? 'mark_read' : 'mark_unread')
      }
    },
    onTrash: () => {
      if (selectedThreadIds.size > 0) runBulkOrganise('trash')
      else if (activeThreadId && effectiveAddress) runOrganiseFor(effectiveAddress, [activeThreadId], 'trash')
    },
  })

  if (isLegacyMailRoute) return null

  if (!isAllInboxes && !address) return <ConnectedMailAccounts />
  if (isCompose && agentCardId && agentCard.isFetching && !resolvedCardDraft) return (
    <Skeleton className="px-[var(--page-gutter)] py-6" label={t('mail.draftLoading')} variant="detail" />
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
  if (isCompose && account && address && agentCardId) return (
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
      forwardMessage={forwardMessageId ? replyTo : undefined}
    />
  )
  if (isCompose && account && address) return (
    <div className="flex h-full flex-col">
      <ScreenHeader backLabel={t('mail.back')} onBack={closeCompose} title={t('mail.compose')} />
      <ConnectedMailCompose
        account={account}
        accounts={accounts.data}
        address={address}
        composeId={composeId}
        gmailDraftId={gmailDraftId}
        initialDraft={resolvedCardDraft ?? routedCardDraft}
        newCompose={newCompose}
        onNewComposeReady={completeNewCompose}
        key={`${composeId ?? 'default'}:${gmailDraftId ?? replyMessageId ?? forwardMessageId ?? 'new'}:${replyMode}`}
        onOpenSettings={() => openMailSettings(account)}
        onSent={closeCompose}
        onStartNewEmail={(id) => navigate(`${mailPath(address)}/compose?compose=${id}&new=1${address.folder ? `&folder=${encodeURIComponent(address.folder)}` : ''}`)}
        onSwitchAccount={(next) => navigate(`${mailPath(next)}/compose`)}
        replyTo={forwardMessageId ? undefined : replyTo}
        forwardMessage={forwardMessageId ? replyTo : undefined}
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

  const compose = isAllInboxes
    ? composeAddress
      ? () => navigate(`${mailPath(composeAddress)}/compose`)
      : undefined
    : account?.canCompose && address && !problemPanel
      ? () => navigate(`${mailPath(address)}/compose${mailFolderSearch(address)}`)
      : undefined

  const refresh = problem
    ? undefined
    : () => {
        void accounts.refetch()
        void activeThreadListQuery.refetch()
      }

  // The shared header owns the mailbox actions. On phones an open email
  // keeps its own Reply action instead.
  const headerActions: PageHeaderAction[] = single && threadId ? [] : [
    ...(refresh ? [{
      compact: true, icon: 'refresh' as const, id: 'refresh-mail', label: t('mail.refresh'), onSelect: refresh, priority: 2,
    }] : []),
    ...(compose ? [{ id: 'new-email', label: t('mail.newEmail'), onSelect: compose, primary: true, priority: 1 }] : []),
    ...((isAllInboxes || account?.canRead) ? [{ id: 'ai-apps', label: t('mail.aiApps'), onSelect: openPrograms, priority: 3 }] : []),
  ]

  const hasStructuredFilter = Boolean(
    structuredApplied.from || structuredApplied.to || structuredApplied.subject || structuredApplied.since,
  )
  const emptyLabel = (query || hasStructuredFilter)
    ? t('mail.emptySearch')
    : filter === 'unread'
      ? t('mail.emptyUnread')
      : filter === 'flagged'
        ? t('mail.filters.emptyFlagged')
        : filter === 'files'
          ? t('mail.filters.emptyFiles')
          : t('mail.emptyAll')

  const degradedAccounts = isAllInboxes ? (unifiedQuery.data?.degraded ?? []) : []

  const handleRowQuickAction = (targetId: string, action: MailboxQuickAction) => {
    const row = threads.find((item) => item.id === targetId)
    const rowAddress: MailAddress | null = isAllInboxes && row?.accountRef
      ? { accountId: row.accountRef.accountId, folder: row.folder, source: row.accountRef.source }
      : address
    runOrganiseFor(rowAddress, [targetId], action)
  }

  const list = (account || isAllInboxes) ? (
    <aside className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-testid="connected-mail-thread-list">
      <MailboxListHeader
        bulk={!problem ? {
          allSelected: threads.length > 0 && selectedThreadIds.size >= threads.length,
          busy: organise.isPending,
          count: selectedThreadIds.size,
          onMove: !isAllInboxes ? () => {
            setMoveTargetIds([...selectedThreadIds])
            setMoveDialogOpen(true)
          } : undefined,
          onOrganise: runBulkOrganise,
          onToggleAll: toggleSelectAll,
          total: threads.length,
        } : undefined}
        filter={filter}
        onFilter={setFilter}
        search={problem ? undefined : {
          draft: searchDraft, onApply: applySearch, onChange: updateSearchDraft, onClear: clearSearch,
        }}
        searchInputRef={searchInputRef}
        structuredSearch={problem ? undefined : {
          from: structuredDraft.from,
          onApply: applySearch,
          onChangeField: (field, value) => setStructuredDraft((prev) => ({ ...prev, [field]: value })),
          onClear: clearSearch,
          onToggleOpen: () => setStructuredDraft((prev) => ({ ...prev, open: !prev.open })),
          open: structuredDraft.open,
          since: structuredDraft.since,
          subject: structuredDraft.subject,
          to: structuredDraft.to,
        }}
      />

      {degradedAccounts.length > 0 ? (
        <div className="border-b border-[var(--warning-border)] bg-[var(--warning-soft)] px-3 py-2 text-xs text-[color:var(--warning-text)]">
          <p className="font-semibold">{t('inbox.degradedBannerHeading')}</p>
          <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            {degradedAccounts.map((item) => {
              const target = accounts.data?.find((a) => a.id === item.accountId && a.source === item.source)
              return (
                <li className="inline-flex items-center gap-1.5" key={`${item.source}:${item.accountId}`}>
                  <span>{item.label}: {item.reason}</span>
                  {target ? (
                    <button
                      className="underline"
                      onClick={() => openMailSettings(target)}
                      type="button"
                    >
                      {t('mail.reconnect')}
                    </button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {/* Beside the reader the problem is said once, in the reader's lane; on
          a phone the list is the only lane, so it says it there. */}
      {problemPanel ? (single ? problemPanel : null) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden"><QueryState
          className="px-4 py-8"
          emptyLabel={emptyLabel}
          errorLabel={t('mail.loadMailboxError')}
          isEmpty={threads.length === 0}
          loadingLabel={t('mail.loadingMail')}
          query={activeThreadListQuery}
        >
          {() => (
            <MailboxThreadList
              ariaLabel={t('mail.conversations')}
              onQuickAction={handleRowQuickAction}
              onSelect={openThread}
              onToggleSelect={toggleThreadSelection}
              selectedId={activeThreadId}
              selectedIds={selectedThreadIds}
              threads={threads.map((row) => asMailboxThread(row, isAllInboxes))}
            />
          )}
        </QueryState></div>
      )}
      {!problemPanel ? <div className="shrink-0 px-3"><PaginationFooter compact
          canNext={Boolean(activeThreadListQuery.data?.nextCursor) && !activeThreadListQuery.isFetching}
          canPrevious={cursors.length > 0}
          label={commonT('pagination.onPage', { count: threads.length })}
          onPageChange={(nextPage) => {
            if (nextPage < cursors.length) { setCursors((current) => current.slice(0, -1)); return }
            const next = activeThreadListQuery.data?.nextCursor
            if (next) setCursors((current) => [...current, next])
          }}
          onPageSizeChange={setPageSize}
          page={cursors.length}
          pageCount={cursors.length + (activeThreadListQuery.data?.nextCursor ? 2 : 1)}
          pageSize={pageSize}
        /></div> : null}
    </aside>
  ) : null

  const batchSummaryPanel = selectedThreadIds.size >= 2 && !single ? (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <div>
        <h2 className="text-lg font-semibold text-[color:var(--tx)]">
          {t('mail.bulk.selectedCount', { count: selectedThreadIds.size })}
        </h2>
        <p className="mt-1 text-sm text-[color:var(--tx3)]">{t('mail.bulk.summaryHelp')}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          className="admin-button admin-button-secondary"
          disabled={organise.isPending}
          onClick={() => runBulkOrganise('mark_read')}
          type="button"
        >
          {t('mail.actions.markRead')}
        </button>
        <button
          className="admin-button admin-button-secondary"
          disabled={organise.isPending}
          onClick={() => runBulkOrganise('flag')}
          type="button"
        >
          {t('mail.actions.flag')}
        </button>
        <button
          className="admin-button admin-button-secondary"
          disabled={organise.isPending}
          onClick={() => runBulkOrganise('archive')}
          type="button"
        >
          {t('mail.actions.archive')}
        </button>
        <button
          className="admin-button admin-button-secondary text-[color:var(--danger-text)]"
          disabled={organise.isPending}
          onClick={() => runBulkOrganise('trash')}
          type="button"
        >
          {t('mail.actions.trash')}
        </button>
        <button
          className="admin-button admin-button-secondary"
          onClick={() => setSelectedThreadIds(new Set())}
          type="button"
        >
          {t('mail.bulk.clearSelection')}
        </button>
      </div>
    </div>
  ) : null

  // "Select an email" only beside a list that has one to select.
  const reader = problemPanel ?? (batchSummaryPanel ?? (activeThreadId ? (
    <QueryState
      className="px-4 py-8"
      errorLabel={t('mail.loadConversationError')}
      loadingLabel={t('mail.loadingConversation')}
      query={conversation}
    >
      {() => conversation.data
        ? <MailReader
          address={effectiveAddress}
          conversation={conversation.data}
          flagged={activeThreadSummary?.flagged}
          heading="h2"
          onAskAgent={() => help.setOpen(true)}
          onForward={forward}
          onOpenCreateTicket={() => setCreateTicketOpen(true)}
          onOpenSaveToDocs={(target) => setSaveToDocsTarget(target)}
          onOpenSendToFinance={(target) => setFinanceTarget(target)}
          onOpenShareInChannel={() => setShareChannelOpen(true)}
          onOrganise={(action) => {
            if (!effectiveAddress || !activeThreadId) return
            if (action === 'move') {
              setMoveTargetIds([activeThreadId])
              setMoveDialogOpen(true)
              return
            }
            runOrganiseFor(effectiveAddress, [activeThreadId], action)
          }}
          onReply={reply}
          organiseBusy={organise.isPending}
          ownAddress={effectiveAccount?.address}
          readError={readError}
          scopeKey={JSON.stringify([effectiveAddress?.source, effectiveAddress?.accountId, effectiveAddress?.folder, conversation.data.id])}
          threadId={activeThreadId}
          unread={activeThreadSummary?.unread}
        />
        : null}
    </QueryState>
  ) : threads.length > 0 ? (
    <p className="flex items-center justify-center px-4 text-sm text-[color:var(--tx3)]">{t('mail.selectConversation')}</p>
  ) : <div />))

  const hasReadableAny = (accounts.data?.some((item) => item.canRead) ?? false)

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)}
      onOpen={() => help.setOpen(true)}
      open={help.open}
      rail={(
        <ConnectedMailHelpRail
          context={{
            accountId: effectiveAddress?.accountId,
            accountLabel: effectiveAccount?.label || effectiveAccount?.address,
            folder: effectiveAddress?.folder,
            isAllInboxes,
            source: effectiveAddress?.source,
            subject: conversation.data?.messages[0]?.subject ?? activeThreadSummary?.subject,
            threadId: activeThreadId,
          }}
          onClose={() => help.setOpen(false)}
        />
      )}
      wide={help.wide}
    >
      <div className="flex h-full flex-col">
        <ScreenHeader
          actions={headerActions}
          backLabel={t('mail.back')}
          leading={!isAllInboxes && account
            ? <MailProviderMark address={account.address} labelled size={20} source={account.source} />
            : undefined}
          onBack={layout === 'single' && threadId ? () => navigation?.performRouteBack() : undefined}
          subtitle={!isAllInboxes && folder && folder.toUpperCase() !== 'INBOX' ? folder : undefined}
          title={isAllInboxes ? t('inbox.allInboxes') : (account?.label ?? t('mail.mail'))}
        />
        {/* Pending is never empty, and an id that resolves to nothing is never a
            working workspace: until the account list settles the thread query is
            disabled, so the list would otherwise read "No emails" on every cold
            load, and an unknown or foreign id would render the full mail surface
            under a title that loaded forever. */}
        {accounts.isLoading
          ? <Skeleton className="px-[var(--page-gutter)] py-6" label={t('mail.loadingAccounts')} variant="list" />
          : accounts.isError && !account && !isAllInboxes
            ? <MailAccountsUnreachable onRetry={() => void accounts.refetch()} />
            : !isAllInboxes && !account
              ? <MailAccountMissing />
              : isAllInboxes && !hasReadableAny
                ? <MailAccountMissing />
                : single && threadId
                  ? reader
                  : single
                    ? <div className="flex min-h-0 flex-1 flex-col">{list}</div>
                    : <MailboxWorkspace conversation={reader} conversationList={list} layout={layout} />}
      </div>

      <SaveMailAttachmentToDocsDialog
        address={effectiveAddress}
        onClose={() => setSaveToDocsTarget(null)}
        target={saveToDocsTarget}
      />

      <CreateTicketFromMailDialog
        address={effectiveAddress}
        defaultDescription={activeThreadSummary?.snippet}
        defaultTitle={conversation.data?.messages[0]?.subject ?? activeThreadSummary?.subject ?? ''}
        hasAttachments={Boolean(conversation.data?.messages.some((msg) => msg.attachments.length > 0))}
        onClose={() => setCreateTicketOpen(false)}
        open={createTicketOpen}
        threadId={activeThreadId ?? null}
      />

      <SendMailToFinanceDialog
        address={effectiveAddress}
        onClose={() => setFinanceTarget(null)}
        target={financeTarget}
      />

      <ShareMailInChannelDialog
        address={effectiveAddress}
        onClose={() => setShareChannelOpen(false)}
        open={shareChannelOpen}
        subject={conversation.data?.messages[0]?.subject ?? activeThreadSummary?.subject}
        threadId={activeThreadId ?? null}
      />

      <Dialog
        dismissDisabled={organise.isPending}
        footer={(
          <>
            <button
              className="admin-button admin-button-secondary"
              disabled={organise.isPending}
              onClick={() => setMoveDialogOpen(false)}
              type="button"
            >
              {t('compose.cancel')}
            </button>
            <button
              className="admin-button admin-button-primary"
              disabled={!moveFolderId || organise.isPending}
              onClick={() => {
                if (!effectiveAddress || moveTargetIds.length === 0 || !moveFolderId) return
                organise.mutate(
                  {
                    address: effectiveAddress,
                    input: {
                      action: 'move',
                      folder: effectiveAddress.folder,
                      targetFolder: moveFolderId,
                      threadIds: moveTargetIds,
                    },
                  },
                  {
                    onSuccess: () => {
                      setMoveDialogOpen(false)
                      setSelectedThreadIds(new Set())
                      if (address && threadId && moveTargetIds.includes(threadId)) {
                        navigate(`${mailPath(address)}${mailFolderSearch(address)}`)
                      }
                    },
                  },
                )
              }}
              type="button"
            >
              {t('mail.actions.move')}
            </button>
          </>
        )}
        onClose={() => setMoveDialogOpen(false)}
        open={moveDialogOpen}
        title={t('mail.actions.moveToFolder')}
      >
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="font-medium text-[color:var(--tx)]">{t('mail.actions.destinationFolder')}</span>
            <select
              className="admin-input"
              onChange={(event) => setMoveFolderId(event.target.value)}
              value={moveFolderId}
            >
              {movableFolders.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
          <FormError>
            {organise.isError ? formErrorMessage(organise.error, t('mail.actions.organiseFailed')) : undefined}
          </FormError>
        </div>
      </Dialog>
    </HelpRailLayout>
  )
}

/** The open email: its subject, then the conversation, scrolled as one. */
const MailReader = ({
  address,
  conversation,
  flagged,
  heading: Heading,
  onAskAgent,
  onForward,
  onOpenCreateTicket,
  onOpenSaveToDocs,
  onOpenSendToFinance,
  onOpenShareInChannel,
  onOrganise,
  onReply,
  organiseBusy,
  ownAddress,
  readError,
  scopeKey,
  threadId,
  unread,
}: {
  address?: MailAddress | null
  conversation: ConnectedMailConversation
  flagged?: boolean
  heading: 'h1' | 'h2'
  onAskAgent?: () => void
  onForward?: (message: ConnectedMailMessage) => void
  onOpenCreateTicket?: () => void
  onOpenSaveToDocs?: (target: SaveToDocsTarget) => void
  onOpenSendToFinance?: (target: FinanceBridgeTarget) => void
  onOpenShareInChannel?: () => void
  onOrganise?: (action: 'archive' | 'flag' | 'mark_read' | 'mark_unread' | 'move' | 'trash' | 'unflag') => void
  onReply: (message: ConnectedMailMessage, mode?: MailReplyMode) => void
  organiseBusy?: boolean
  ownAddress?: string
  readError?: string
  scopeKey: string
  threadId?: string
  unread?: boolean
}) => {
  const { t } = useTranslation('mailConnections')
  return (
    <div className="flex min-h-0 min-w-0 flex-col overflow-y-auto px-[var(--page-gutter)] py-4">
      <Heading className="mb-4 text-lg font-semibold text-[color:var(--tx)]">
        {conversation.messages[0]?.subject || t('mail.noSubject')}
      </Heading>
      <FormError className="mb-4">{readError}</FormError>
      <ConnectedMailConversationView
        address={address}
        conversation={conversation}
        flagged={flagged}
        onAskAgent={onAskAgent}
        onForward={onForward}
        onOpenCreateTicket={onOpenCreateTicket}
        onOpenSaveToDocs={onOpenSaveToDocs}
        onOpenSendToFinance={onOpenSendToFinance}
        onOpenShareInChannel={onOpenShareInChannel}
        onOrganise={onOrganise}
        onReply={onReply}
        organiseBusy={organiseBusy}
        ownAddress={ownAddress}
        scopeKey={scopeKey}
        threadId={threadId}
        unread={unread}
      />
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
      <button className="mt-3 admin-button admin-button-secondary" onClick={() => navigate('/channels/inbox')} type="button">{t('mail.chooseAccount')}</button>
    </section>
  )
}
