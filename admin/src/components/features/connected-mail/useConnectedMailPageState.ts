import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type {
  ConnectedMailAccountRecord,
  ConnectedMailMessage,
  ConnectedMailOrganiseAction,
  ConnectedMailThreadFilter,
  MailReplyMode,
} from '@nessie/schemas'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  mailFolderSearch,
  mailForwardPath,
  mailPath,
  mailReplyPath,
  type MailAddress,
  useConnectedMailConversation,
  useConnectedMailThreads,
  useConnectedMailUnifiedThreads,
  useOrganiseConnectedMailThreads,
} from '../../../facades/mail/hooks'
import { useMarkConnectedMailRead } from '../../../facades/mail/read-state'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useToasts } from '../../../providers/ToastProvider'
import { type FinanceBridgeTarget } from './MailBridgeDialogs'
import { type SaveToDocsTarget } from './SaveMailAttachmentToDocsDialog'
import { useMailboxKeyboardShortcuts } from './useMailboxKeyboardShortcuts'
import {
  EMPTY_STRUCTURED_SEARCH,
  newMailAddress,
  type StructuredSearchState,
  unreadToggle,
} from './connected-mail-page-helpers'

export const useConnectedMailPageState = ({
  account,
  accountIdentity,
  accountsData,
  accountsRefetch,
  address,
  filter,
  forwardMessageId,
  isAllInboxes,
  isCompose,
  isLegacyMailRoute,
  layout,
  pageSize,
  replyMessageId,
  replyThreadId,
  routeSearch,
  threadId,
}: {
  account?: ConnectedMailAccountRecord
  accountIdentity: string
  accountsData?: ConnectedMailAccountRecord[]
  accountsRefetch: () => Promise<unknown>
  address: MailAddress | null
  filter: ConnectedMailThreadFilter
  forwardMessageId?: string
  isAllInboxes: boolean
  isCompose: boolean
  isLegacyMailRoute: boolean
  layout: string
  pageSize: number
  replyMessageId?: string
  replyThreadId?: string
  routeSearch: string
  threadId?: string
}) => {
  const { t } = useTranslation('mailConnections')
  const { pushToast } = useToasts()
  const navigate = useOpenRoute()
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
  const [cursorState, setCursorState] = useState<{ identity: string; values: string[] }>({
    identity: '',
    values: [],
  })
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
    isAllInboxes && (accountsData?.some((item) => item.canRead) ?? false),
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
      return accountsData?.find(
        (item) =>
          item.source === selectedUnifiedThread.address.source
          && item.id === selectedUnifiedThread.address.accountId,
      )
    }
    return accountsData?.find((item) => item.canCompose && item.status === 'active')
      ?? accountsData?.find((item) => item.canRead)
  }, [account, accountsData, isAllInboxes, selectedUnifiedThread])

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
  // Thread and folder IDs are local to the mailbox that opened the picker.
  const moveScope = JSON.stringify([listIdentity, cursor, effectiveAddress, activeThreadId, isCompose])
  const [move, setMove] = useState<{ scope: string; ids: string[] } | null>(null)
  const moveTargetIds = move?.scope === moveScope && effectiveAccount?.canRead ? move.ids : null
  useEffect(() => {
    if (move && !moveTargetIds) setMove(null)
  }, [move, moveTargetIds])
  const openMove = (ids: string[]) => {
    if (effectiveAddress && ids.length) setMove({ scope: moveScope, ids })
  }
  const finishMove = () => {
    setMove(null)
    setSelectedThreadIds(new Set())
    if (!activeThreadId || !moveTargetIds?.includes(activeThreadId)) return
    if (isAllInboxes) setSelectedUnifiedThread(null)
    else if (address) navigate(`${mailPath(address)}${mailFolderSearch(address)}`)
  }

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
  const latestMessage = conversation.data?.messages[conversation.data.messages.length - 1]
  const targetMessageId = replyMessageId ?? forwardMessageId
  const replyTo = targetMessageId === 'latest'
    ? latestMessage
    : conversation.data?.messages.find((message) => message.id === targetMessageId)

  // A read that fails because the sign-in expired marks the account on the
  // server; reading the account again is what lets the page say "Reconnect"
  // instead of a bare failure.
  useEffect(() => {
    if (threadQuery.isError || unifiedQuery.isError) void accountsRefetch()
  }, [accountsRefetch, threadQuery.isError, unifiedQuery.isError])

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
        onError: (error) => {
          pushToast({
            body: formErrorMessage(error, t('mail.actions.organiseFailed')),
            title: t('mail.actions.organiseFailed'),
          })
        },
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
    navigate(`${mailPath(address)}/threads/${encodeURIComponent(id)}${routeSearch}`)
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

  const composeAddress = newMailAddress({ accounts: accountsData ?? [], isAllInboxes, open: effectiveAddress })

  useMailboxKeyboardShortcuts({
    enabled: !isLegacyMailRoute && !isCompose && !moveTargetIds && !createTicketOpen
      && !shareChannelOpen && !saveToDocsTarget && !financeTarget,
    onArchive: () => {
      if (selectedThreadIds.size > 0) runBulkOrganise('archive')
      else if (activeThreadId && effectiveAddress) runOrganiseFor(effectiveAddress, [activeThreadId], 'archive')
    },
    onCompose: () => {
      if (composeAddress) {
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
    onForward: () => { if (latestMessage) forward(latestMessage) },
    onMoveThread: moveThreadStep,
    onReply: () => { if (latestMessage) reply(latestMessage) },
    onReplyAll: () => { if (latestMessage) reply(latestMessage, 'all') },
    onToggleUnread: () => {
      if (selectedThreadIds.size > 0) {
        runBulkOrganise(unreadToggle(threads.filter((item) => selectedThreadIds.has(item.id))))
      } else if (activeThreadId && effectiveAddress) {
        runOrganiseFor(effectiveAddress, [activeThreadId], activeThreadSummary?.unread ? 'mark_read' : 'mark_unread')
      }
    },
    onTrash: () => {
      if (selectedThreadIds.size > 0) runBulkOrganise('trash')
      else if (activeThreadId && effectiveAddress) runOrganiseFor(effectiveAddress, [activeThreadId], 'trash')
    },
  })

  return {
    activeThreadId,
    activeThreadListQuery,
    activeThreadSummary,
    applySearch,
    clearSearch,
    composeAddress,
    conversation,
    createTicketOpen,
    cursors,
    effectiveAccount,
    effectiveAddress,
    financeTarget,
    forward,
    closeMove: () => setMove(null),
    finishMove,
    moveTargetIds,
    openMove,
    openThread,
    organise,
    query,
    readError,
    reply,
    replyTo,
    runBulkOrganise,
    runOrganiseFor,
    saveToDocsTarget,
    searchDraft,
    searchInputRef,
    selectedThreadIds,
    setCreateTicketOpen,
    setCursors,
    setFinanceTarget,
    setSaveToDocsTarget,
    setSelectedThreadIds,
    setShareChannelOpen,
    setStructuredDraft,
    shareChannelOpen,
    structuredApplied,
    structuredDraft,
    threadQuery,
    threads,
    toggleSelectAll,
    toggleThreadSelection,
    unifiedQuery,
    updateSearchDraft,
  }
}
