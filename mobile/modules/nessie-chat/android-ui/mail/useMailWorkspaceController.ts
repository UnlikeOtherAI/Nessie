import { useCallback, useEffect, useRef, useState } from 'react'
import { BackHandler } from 'react-native'
import { record, string as text } from '../conversation-model'
import type { ChatSession } from '../session'
import { waitForChatRetry } from '../useTranscript'
import { newMailIdempotencyKey } from './mailAttachmentBridge'
import { buildComposeDraftSeed, extractThreadSuggestions, inverseOrganiseAction } from './mailComposeHelpers'
import type { ParsedComposeRoute, ParsedMailRoute } from './mailRoutes'
import {
  EMPTY_MAIL_SEARCH, isValidEmailRecipient, parseMailAccounts, parseMailFolders, parseMailThreads,
  parseSearchTokens, type ComposeDraftSnapshot, type ConnectedMailAccountRecord, type ComposeMode,
  type ConnectedMailConversation, type ConnectedMailFolder, type ConnectedMailMessage,
  type ConnectedMailOrganiseAction, type ConnectedMailSource, type ConnectedMailThreadFilter,
  type ConnectedMailThreadSummary, type HeldSendState, type MailSearchFilters,
} from './mailTypes'

export type ActiveThreadRef = {
  id: string; source: ConnectedMailSource; accountId: string; folder?: string; flagged?: boolean
}

export type UndoOrganiseState = {
  label: string; source: ConnectedMailSource; accountId: string; folder?: string
  threadIds: string[]; inverseAction: ConnectedMailOrganiseAction; targetFolder?: string
}

export function useMailWorkspaceController({
  api, initialRoute, split, t, onBack,
}: {
  api: ChatSession
  initialRoute: ParsedMailRoute | ParsedComposeRoute
  split: boolean
  t: (key: string, ...args: Array<string | number>) => string
  onBack?: () => void
}) {
  const mailInit = initialRoute.kind === 'mail' ? initialRoute : undefined
  const [accounts, setAccounts] = useState<ConnectedMailAccountRecord[]>([])
  const [scope, setScope] = useState<'all' | 'account'>(mailInit?.scope ?? 'all')
  const [source, setSource] = useState<ConnectedMailSource | undefined>(initialRoute.source)
  const [accountId, setAccountId] = useState<string | undefined>(initialRoute.accountId)
  const [folder, setFolder] = useState(initialRoute.folder || 'INBOX')
  const [folders, setFolders] = useState<ConnectedMailFolder[]>([])
  const [filter, setFilter] = useState<ConnectedMailThreadFilter>(mailInit?.filter ?? 'all')
  const [searchOpen, setSearchOpen] = useState(Boolean(
    mailInit && (mailInit.search.from || mailInit.search.to || mailInit.search.subject || mailInit.search.since),
  ))
  const [searchInput, setSearchInput] = useState(mailInit?.search.query ?? '')
  const [searchFilters, setSearchFilters] = useState<MailSearchFilters>(mailInit?.search ?? EMPTY_MAIL_SEARCH)
  const [threads, setThreads] = useState<ConnectedMailThreadSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | undefined>()
  const [loaded, setLoaded] = useState(false)
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<unknown>()
  const [selectedThread, setSelectedThread] = useState<ActiveThreadRef | null>(
    mailInit?.threadId && mailInit.source && mailInit.accountId
      ? { id: mailInit.threadId, source: mailInit.source, accountId: mailInit.accountId, folder: mailInit.folder }
      : null,
  )
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set())
  const [folderSheetMode, setFolderSheetMode] = useState<'browse' | 'move' | null>(null)
  const [moveTargets, setMoveTargets] = useState<ActiveThreadRef[]>([])
  const [undoOrganise, setUndoOrganise] = useState<UndoOrganiseState | null>(null)
  const [heldSend, setHeldSend] = useState<HeldSendState | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [bannerText, setBannerText] = useState('')
  const [composeDraft, setComposeDraft] = useState<ComposeDraftSnapshot | null>(null)
  const [composeSuggestions, setComposeSuggestions] = useState<Array<{ email: string; name?: string }>>([])
  const composeInitRef = useRef(false)
  const eventCursor = useRef('')

  useEffect(() => {
    if (initialRoute.kind === 'mail') {
      setScope(initialRoute.scope)
      setSource(initialRoute.source)
      setAccountId(initialRoute.accountId)
      setFolder(initialRoute.folder || 'INBOX')
      setFilter(initialRoute.filter)
      setSearchInput(initialRoute.search.query)
      setSearchFilters(initialRoute.search)
      setSelectedThread(
        initialRoute.threadId && initialRoute.source && initialRoute.accountId
          ? {
              id: initialRoute.threadId,
              source: initialRoute.source,
              accountId: initialRoute.accountId,
              folder: initialRoute.folder,
            }
          : null,
      )
      setComposeDraft(null)
    } else if (initialRoute.kind === 'compose') {
      composeInitRef.current = false
    }
  }, [initialRoute])

  useEffect(() => {
    void api.get('/api/v1/comms/mail/accounts').then(raw => {
      const list = parseMailAccounts(raw)
      setAccounts(list)
      if (initialRoute.kind === 'compose' && !composeInitRef.current) {
        composeInitRef.current = true
        setComposeDraft(buildComposeDraftSeed({
          mode: initialRoute.mode ?? 'new',
          accounts: list,
          preferredSource: initialRoute.source,
          preferredAccountId: initialRoute.accountId,
          folder: initialRoute.folder,
          overrideTo: initialRoute.to && isValidEmailRecipient(initialRoute.to) ? initialRoute.to : undefined,
          subjectOverride: initialRoute.subject,
          bodyOverride: initialRoute.body,
          draftId: initialRoute.draftId,
        }))
      }
    }).catch(() => undefined)
  }, [api, initialRoute])

  const loadThreads = useCallback(async (cursor?: string) => {
    setPending(true)
    setProblem(undefined)
    try {
      const merged = parseSearchTokens(searchInput, searchFilters)
      const params = new URLSearchParams()
      params.set('pageSize', '25')
      if (filter !== 'all') params.set('filter', filter)
      if (merged.query) params.set('query', merged.query)
      if (merged.from) params.set('from', merged.from)
      if (merged.to) params.set('to', merged.to)
      if (merged.subject) params.set('subject', merged.subject)
      if (merged.since) params.set('since', merged.since)
      if (cursor) params.set('cursor', cursor)

      const isAccount = scope === 'account' && source && accountId
      if (isAccount && folder) params.set('folder', folder)
      const endpoint = isAccount
        ? `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}/threads`
        : '/api/v1/comms/mail/inbox/threads'
      const raw = await api.get(`${endpoint}?${params.toString()}`)
      const parsed = parseMailThreads(raw)
      setNextCursor(parsed.nextCursor)
      setThreads(current => {
        const byKey = new Map<string, ConnectedMailThreadSummary>()
        for (const item of [...(cursor ? current : []), ...parsed.items]) {
          const key = `${item.accountRef?.accountId ?? accountId ?? ''}:${item.id}`
          byKey.set(key, item)
        }
        return [...byKey.values()]
      })
      setLoaded(true)
    } catch (error) {
      setProblem(error)
    } finally {
      setPending(false)
    }
  }, [accountId, api, filter, folder, scope, searchFilters, searchInput, source])

  useEffect(() => {
    const timer = setTimeout(() => { void loadThreads() }, searchInput ? 220 : 0)
    return () => clearTimeout(timer)
  }, [loadThreads, searchInput])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const observe = async () => {
      while (!signal.aborted) {
        try {
          await api.channelEvents(eventCursor.current, (name, id) => {
            if (signal.aborted) return
            if (id) eventCursor.current = id
            if (['mail.account.updated', 'mail.send.settled', 'connected', 'realtime.gap'].includes(name)) {
              void loadThreads()
            }
          }, signal)
        } catch {
          // Retry on bounded interval.
        }
        await waitForChatRetry(signal)
      }
    }
    void observe()
    return () => controller.abort()
  }, [api, loadThreads])

  useEffect(() => {
    const activeSrc = source ?? accounts[0]?.source
    const activeAcc = accountId ?? accounts[0]?.id
    if (!activeSrc || !activeAcc) return
    void api.get(`/api/v1/comms/mail/accounts/${encodeURIComponent(activeSrc)}/${encodeURIComponent(activeAcc)}/folders`)
      .then(raw => setFolders(parseMailFolders(raw)))
      .catch(() => undefined)
  }, [accountId, accounts, api, source])

  useEffect(() => {
    if (!heldSend) { setSecondsLeft(0); return }
    let cancelled = false
    let verifying = false
    const verifySettlement = async () => {
      if (verifying) return
      verifying = true
      const actionPath = `/api/v1/comms/mail/send-actions/${encodeURIComponent(heldSend.actionId)}`
      for (let attempt = 0; attempt < 15 && !cancelled; attempt += 1) {
        try {
          const res = record(await api.get(actionPath))
          const state = text(res.state)
          if (state === 'sent') {
            if (!cancelled) {
              setHeldSend(null)
              setBannerText(t('Email sent'))
              void loadThreads()
            }
            return
          }
          if (state === 'cancelled' || state === 'draft') {
            if (!cancelled) {
              setHeldSend(null)
              setComposeDraft({ ...heldSend.snapshot, idempotencyKey: newMailIdempotencyKey() })
              setBannerText(t('Send cancelled — draft restored'))
            }
            return
          }
          if (state === 'delivery_unknown' || state === 'failed') {
            if (!cancelled) {
              setHeldSend(null)
              setBannerText(t('Delivery failed — check Sent mail before resending'))
            }
            return
          }
        } catch {
          // Transient poll error; continue retrying until settled or exhausted.
        }
        await new Promise(resolve => setTimeout(resolve, 800))
      }
      if (!cancelled) {
        setHeldSend(null)
        setBannerText(t('Delivery failed — check Sent mail before resending'))
      }
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((heldSend.sendAfterMs - Date.now()) / 1000))
      setSecondsLeft(remaining)
      if (remaining === 0) void verifySettlement()
    }
    tick()
    const interval = setInterval(tick, 400)
    return () => { cancelled = true; clearInterval(interval) }
  }, [api, heldSend, loadThreads, t])

  const selectionMode = selectedIds.size > 0
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (composeDraft) { setComposeDraft(null); return true }
      if (folderSheetMode) { setFolderSheetMode(null); return true }
      if (searchOpen) { setSearchOpen(false); return true }
      if (selectionMode) { setSelectedIds(new Set()); return true }
      if (!split && selectedThread) { setSelectedThread(null); return true }
      if (onBack) { onBack(); return true }
      return false
    })
    return () => sub.remove()
  }, [composeDraft, folderSheetMode, onBack, searchOpen, selectedThread, selectionMode, split])

  const refForSummary = useCallback((item: ConnectedMailThreadSummary): ActiveThreadRef | null => {
    const s = item.accountRef?.source ?? source
    const a = item.accountRef?.accountId ?? accountId
    if (!s || !a) return null
    return { id: item.id, source: s, accountId: a, folder: item.folder ?? folder, flagged: item.flagged }
  }, [accountId, folder, source])

  const runOrganise = async (
    targets: readonly ActiveThreadRef[],
    actionName: ConnectedMailOrganiseAction,
    targetFolder?: string,
    recordUndo = true,
  ) => {
    if (!targets.length) return
    type AccountGroup = { source: ConnectedMailSource; accountId: string; folder?: string; ids: string[] }
    const grouped = new Map<string, AccountGroup>()
    for (const ref of targets) {
      const key = `${ref.source}:${ref.accountId}:${ref.folder ?? ''}`
      const existing = grouped.get(key)
      if (existing) existing.ids.push(ref.id)
      else grouped.set(key, { source: ref.source, accountId: ref.accountId, folder: ref.folder, ids: [ref.id] })
    }
    try {
      for (const group of grouped.values()) {
        const url = `/api/v1/comms/mail/accounts/${encodeURIComponent(group.source)}`
          + `/${encodeURIComponent(group.accountId)}/threads/organise`
        await api.request(url, 'POST', {
          ...(group.folder ? { folder: group.folder } : {}),
          threadIds: group.ids,
          action: actionName,
          ...(targetFolder ? { targetFolder } : {}),
        })
      }
      setThreads(current => {
        const ids = new Set(targets.map(item => item.id))
        if (actionName === 'archive' || actionName === 'trash' || actionName === 'move') {
          return current.filter(row => !ids.has(row.id))
        }
        return current.map(row => {
          if (!ids.has(row.id)) return row
          if (actionName === 'mark_read') return { ...row, unread: false }
          if (actionName === 'mark_unread') return { ...row, unread: true }
          if (actionName === 'flag') return { ...row, flagged: true }
          if (actionName === 'unflag') return { ...row, flagged: false }
          return row
        })
      })
      if (selectedThread && targets.some(item => item.id === selectedThread.id)) {
        if (actionName === 'archive' || actionName === 'trash' || actionName === 'move') {
          setSelectedThread(null)
        } else if (actionName === 'flag' || actionName === 'unflag') {
          setSelectedThread(curr => curr ? { ...curr, flagged: actionName === 'flag' } : null)
        }
      }
      setSelectedIds(new Set())
      if (recordUndo && grouped.size === 1) {
        const first = [...grouped.values()][0]!
        const inv = inverseOrganiseAction(actionName, first.folder)
        if (inv) {
          const msgKey = actionName === 'archive' ? 'Moved to Archive'
            : actionName === 'trash' ? 'Moved to Trash'
              : actionName === 'mark_read' ? 'Marked as read'
                : actionName === 'mark_unread' ? 'Marked as unread'
                  : actionName === 'move' ? 'Moved to %@' : 'Flag updated'
          setUndoOrganise({
            label: msgKey === 'Moved to %@' ? t(msgKey, targetFolder ?? '') : t(msgKey),
            source: first.source, accountId: first.accountId, folder: targetFolder ?? first.folder,
            threadIds: first.ids, inverseAction: inv.action, targetFolder: inv.targetFolder,
          })
        }
      }
    } catch (error) {
      setProblem(error)
    }
  }

  const performUndoOrganise = async () => {
    if (!undoOrganise) return
    const item = undoOrganise
    setUndoOrganise(null)
    await runOrganise(
      item.threadIds.map(id => ({ id, source: item.source, accountId: item.accountId, folder: item.folder })),
      item.inverseAction,
      item.targetFolder,
      false,
    )
    void loadThreads()
  }

  const performUndoSend = async () => {
    if (!heldSend) return
    const item = heldSend
    setHeldSend(null)
    try {
      await api.request(`/api/v1/comms/mail/send-actions/${encodeURIComponent(item.actionId)}/undo`, 'POST', {})
      setBannerText(t('Send cancelled — draft restored'))
      setComposeDraft({ ...item.snapshot, idempotencyKey: newMailIdempotencyKey() })
    } catch {
      setBannerText(t('Could not undo — email may already be sent'))
    }
  }

  const openThread = (item: ConnectedMailThreadSummary) => {
    const ref = refForSummary(item)
    if (!ref) return
    if (selectionMode) {
      setSelectedIds(prev => {
        const next = new Set(prev)
        if (next.has(item.id)) next.delete(item.id)
        else next.add(item.id)
        return next
      })
      return
    }
    setSelectedThread(ref)
    if (item.unread) {
      setThreads(curr => curr.map(r => r.id === item.id ? { ...r, unread: false } : r))
    }
  }

  const openNewCompose = () => {
    setComposeSuggestions([])
    setComposeDraft(buildComposeDraftSeed({
      mode: 'new', accounts, preferredSource: source, preferredAccountId: accountId, folder,
    }))
  }

  const openReplyCompose = (
    mode: ComposeMode,
    conv: ConnectedMailConversation,
    focusMsg?: ConnectedMailMessage,
    overrideTo?: string,
  ) => {
    if (!selectedThread) return
    setComposeSuggestions(extractThreadSuggestions(conv))
    setComposeDraft(buildComposeDraftSeed({
      mode, accounts, preferredSource: selectedThread.source, preferredAccountId: selectedThread.accountId,
      folder: selectedThread.folder, conversation: conv, focusMessage: focusMsg, overrideTo,
    }))
  }

  return {
    accounts, scope, setScope, source, setSource, accountId, setAccountId, folder, setFolder, folders,
    filter, setFilter, searchOpen, setSearchOpen, searchInput, setSearchInput, searchFilters, setSearchFilters,
    threads, nextCursor, loaded, pending, problem, selectedThread, setSelectedThread,
    selectedIds, setSelectedIds, selectionMode, folderSheetMode, setFolderSheetMode,
    moveTargets, setMoveTargets, undoOrganise, heldSend, setHeldSend, secondsLeft, bannerText, setBannerText,
    composeDraft, setComposeDraft, composeSuggestions, loadThreads, refForSummary, runOrganise,
    performUndoOrganise, performUndoSend, openThread, openNewCompose, openReplyCompose,
  }
}
