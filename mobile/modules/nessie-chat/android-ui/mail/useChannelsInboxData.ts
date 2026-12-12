import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatSession } from '../session'
import { waitForChatRetry } from '../useTranscript'
import { hapticSelection } from './mailAttachmentBridge'
import {
  parseChannelsInboxUnread, parseMailAccounts, parseMailFolders, parseMailSummary,
  type ChannelsInboxUnreadResponse, type ConnectedMailAccountRecord, type ConnectedMailAccountSummaryResponse,
  type ConnectedMailFolder, type ConnectedMailSource,
} from './mailTypes'

export type ChannelsInboxMarkReadScope =
  | { scope: 'project'; projectId: string }
  | { scope: 'channel'; channelId: string }
  | { scope: 'direct' }
  | { scope: 'shared' }
  | { scope: 'threads' }

const REFRESH_EVENTS = new Set([
  'mail.account.updated', 'mail.send.settled', 'message.new', 'message.reply',
  'thread.read', 'channel.read', 'connected', 'realtime.gap',
])

const emptyUnread: ChannelsInboxUnreadResponse = {
  projects: [], direct: [], shared: [],
  projectsUnreadTotal: 0, directUnreadTotal: 0, sharedUnreadTotal: 0, threadsUnreadTotal: 0,
}

const emptySummary: ConnectedMailAccountSummaryResponse = { totalUnread: 0, accounts: [] }

export function useChannelsInboxData(api: ChatSession, enabled = true) {
  const [accounts, setAccounts] = useState<ConnectedMailAccountRecord[]>([])
  const [summary, setSummary] = useState<ConnectedMailAccountSummaryResponse>(emptySummary)
  const [unread, setUnread] = useState<ChannelsInboxUnreadResponse>(emptyUnread)
  const [foldersByAccount, setFoldersByAccount] = useState<Record<string, ConnectedMailFolder[]>>({})
  const [loadingFolders, setLoadingFolders] = useState<Record<string, boolean>>({})
  const [loaded, setLoaded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [problem, setProblem] = useState<unknown>()
  const eventCursor = useRef('')

  const refresh = useCallback(async (showSpinner = false) => {
    if (!enabled) return
    if (showSpinner) setRefreshing(true)
    setProblem(undefined)
    try {
      const [accRes, sumRes, unreadRes] = await Promise.allSettled([
        api.get('/api/v1/comms/mail/accounts'),
        api.get('/api/v1/comms/mail/accounts/summary'),
        api.get('/api/v1/messaging/channels/inbox/unread'),
      ])
      if (accRes.status === 'fulfilled') setAccounts(parseMailAccounts(accRes.value))
      if (sumRes.status === 'fulfilled') setSummary(parseMailSummary(sumRes.value))
      if (unreadRes.status === 'fulfilled') setUnread(parseChannelsInboxUnread(unreadRes.value))
      if (accRes.status === 'rejected' && sumRes.status === 'rejected' && unreadRes.status === 'rejected') {
        setProblem(unreadRes.reason)
      }
      setLoaded(true)
    } finally {
      if (showSpinner) setRefreshing(false)
    }
  }, [api, enabled])

  useEffect(() => {
    if (!enabled) return
    void refresh(false)
    const controller = new AbortController()
    const { signal } = controller
    const observe = async () => {
      while (!signal.aborted) {
        try {
          await api.channelEvents(eventCursor.current, (name, id) => {
            if (signal.aborted) return
            if (id) eventCursor.current = id
            if (REFRESH_EVENTS.has(name)) void refresh(false)
          }, signal)
        } catch {
          // Reconnect after bounded interval.
        }
        await waitForChatRetry(signal)
      }
    }
    void observe()
    return () => controller.abort()
  }, [api, enabled, refresh])

  const loadFolders = useCallback(async (source: ConnectedMailSource, accountId: string, force = false) => {
    const key = `${source}:${accountId}`
    if (!force && foldersByAccount[key]) return
    setLoadingFolders(current => ({ ...current, [key]: true }))
    try {
      const url = `/api/v1/comms/mail/accounts/${encodeURIComponent(source)}/${encodeURIComponent(accountId)}/folders`
      const raw = await api.get(url)
      setFoldersByAccount(current => ({ ...current, [key]: parseMailFolders(raw) }))
    } finally {
      setLoadingFolders(current => ({ ...current, [key]: false }))
    }
  }, [api, foldersByAccount])

  const markScopeRead = useCallback(async (input: ChannelsInboxMarkReadScope) => {
    hapticSelection()
    setUnread(current => {
      if (input.scope === 'threads') return { ...current, threadsUnreadTotal: 0 }
      if (input.scope === 'direct') return { ...current, direct: [], directUnreadTotal: 0 }
      if (input.scope === 'shared') return { ...current, shared: [], sharedUnreadTotal: 0 }
      if (input.scope === 'project') {
        const projects = current.projects.filter(p => p.projectId !== input.projectId)
        return { ...current, projects, projectsUnreadTotal: projects.reduce((s, p) => s + p.unreadCount, 0) }
      }
      return current
    })
    try {
      await api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', input)
    } finally {
      void refresh(false)
    }
  }, [api, refresh])

  return {
    accounts, summary, unread, foldersByAccount, loadingFolders, loaded, refreshing, problem,
    refresh, loadFolders, markScopeRead,
  }
}
