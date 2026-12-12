import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BackHandler, FlatList, Pressable, RefreshControl, StyleSheet, Switch, Text, useWindowDimensions, View,
} from 'react-native'
import { AndroidConversation } from './Conversation'
import {
  label, number, record, records, roomThreadPath, string as text, type ChatRecord,
} from './conversation-model'
import { ChatForeground } from './foreground'
import { hapticSelection } from './mail/mailAttachmentBridge'
import { mailText } from './mail/mailStrings'
import { formatMailTimestamp } from './mail/mailTypes'
import type { ChatSession } from './session'
import { waitForChatRetry } from './useTranscript'
import {
  ChatButton, colors, workspaceDivider, WorkspaceIconButton, WorkspaceStatus, WorkspaceText,
} from './WorkspacePrimitives'
import { byId, urlId, type Directory } from './workspace-data'

type SelectedThread = {
  channelId: string
  threadId: string
  rootMessageId?: string
  title: string
}

export function AndroidThreadsInboxScreen({
  api, directory, palette, action, initialUnreadOnly = false, initialThreadId, dockClearance = 0, onBack,
}: {
  api: ChatSession; directory: Directory; palette: Record<string, string>
  action: (id: string, value?: string) => void
  initialUnreadOnly?: boolean; initialThreadId?: string; dockClearance?: number; onBack?: () => void
}) {
  const t = useCallback((key: string, ...args: Array<string | number>) => mailText(palette, key, ...args), [palette])
  const theme = colors(palette)
  const { width } = useWindowDimensions()
  const split = width >= 600
  const [unreadOnly, setUnreadOnly] = useState(initialUnreadOnly)
  const [rows, setRows] = useState<ChatRecord[]>([])
  const [unreadTotal, setUnreadTotal] = useState(0)
  const [nextCursor, setNextCursor] = useState<string | undefined>()
  const [loaded, setLoaded] = useState(false)
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<unknown>()
  const [markingAll, setMarkingAll] = useState(false)
  const [markingRows, setMarkingRows] = useState<ReadonlySet<string>>(new Set())
  const [selected, setSelected] = useState<SelectedThread | null>(null)
  const inFlight = useRef(false)
  const eventCursor = useRef('')

  const load = useCallback(async (cursor?: string) => {
    if (inFlight.current && cursor) return
    inFlight.current = true
    setPending(true)
    setProblem(undefined)
    try {
      const params = new URLSearchParams()
      if (unreadOnly) params.set('unread', 'true')
      if (cursor) params.set('cursor', cursor)
      const qs = params.toString()
      const data = record(await api.get(`/api/v1/messaging/channels/inbox/threads${qs ? `?${qs}` : ''}`))
      const items = records(data.items)
      setUnreadTotal(number(data.unreadTotal))
      setNextCursor(data.hasMore === true ? text(data.nextCursor) || undefined : undefined)
      setRows(current => {
        const merged = new Map<string, ChatRecord>()
        for (const item of [...(cursor ? current : []), ...items]) {
          const k = text(item.rootMessageId) || text(item.threadId)
          if (k) merged.set(k, item)
        }
        return [...merged.values()]
      })
      setLoaded(true)
    } catch (error) {
      setProblem(error)
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }, [api, unreadOnly])

  useEffect(() => {
    void load()
    const controller = new AbortController()
    const { signal } = controller
    const observe = async () => {
      while (!signal.aborted) {
        try {
          await api.channelEvents(eventCursor.current, (name, id) => {
            if (signal.aborted) return
            if (id) eventCursor.current = id
            if (['message.new', 'message.reply', 'thread.read', 'channel.read', 'realtime.gap'].includes(name)) {
              void load()
            }
          }, signal)
        } catch {
          // Retry after bounded backoff.
        }
        await waitForChatRetry(signal)
      }
    }
    void observe()
    return () => controller.abort()
  }, [api, load])

  useEffect(() => {
    if (!initialThreadId || !rows.length) return
    const match = rows.find(
      row => text(row.threadId) === initialThreadId || text(row.rootMessageId) === initialThreadId,
    )
    if (match) {
      const ch = directory.channels.find(c => byId(c) === text(match.channelId))
      setSelected({
        channelId: text(match.channelId),
        threadId: text(match.threadId),
        rootMessageId: text(match.threadTitle) ? undefined : text(match.rootMessageId) || undefined,
        title: text(match.threadTitle) || (ch ? label(ch) : text(match.channelLabel)) || t('Thread'),
      })
    }
  }, [directory.channels, initialThreadId, rows, t])

  useEffect(() => {
    if (split) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selected) {
        setSelected(null)
        return true
      }
      if (onBack) {
        onBack()
        return true
      }
      return false
    })
    return () => sub.remove()
  }, [onBack, selected, split])

  const markRowRead = async (row: ChatRecord) => {
    const root = text(row.rootMessageId)
    const threadId = text(row.threadId)
    if (!root || !threadId || markingRows.has(root)) return
    hapticSelection()
    setMarkingRows(prev => new Set(prev).add(root))
    try {
      const lastReadMessageId = byId(record(row.latestReply))
      await api.request(`/api/v1/messaging/threads/${urlId(threadId)}/read`, 'POST', {
        rootMessageId: root,
        ...(lastReadMessageId ? { lastReadMessageId } : {}),
      })
      setRows(current => current.map(item =>
        text(item.rootMessageId) === root ? { ...item, unread: false } : item))
      setUnreadTotal(current => Math.max(0, current - 1))
    } catch (error) {
      setProblem(error)
    } finally {
      setMarkingRows(prev => {
        const next = new Set(prev)
        next.delete(root)
        return next
      })
    }
  }

  const markAllRead = async () => {
    if (markingAll) return
    hapticSelection()
    setMarkingAll(true)
    try {
      await api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', { scope: 'threads' })
      setRows(current => unreadOnly ? [] : current.map(item => ({ ...item, unread: false })))
      setUnreadTotal(0)
    } catch (error) {
      setProblem(error)
    } finally {
      setMarkingAll(false)
    }
  }

  const openRow = (row: ChatRecord) => {
    const channelId = text(row.channelId)
    const threadId = text(row.threadId)
    if (!channelId || !threadId) return
    const threadTitle = text(row.threadTitle)
    const ch = directory.channels.find(c => byId(c) === channelId)
    const title = threadTitle || (ch ? label(ch) : text(row.channelLabel)) || t('Thread')
    setSelected({
      channelId,
      threadId,
      rootMessageId: threadTitle ? undefined : text(row.rootMessageId) || undefined,
      title,
    })
    if (row.unread === true) {
      void markRowRead(row)
    }
  }

  const selectedChannel = useMemo(
    () => (selected ? directory.channels.find(c => byId(c) === selected.channelId) : undefined),
    [directory.channels, selected],
  )

  const listPane = (
    <View style={[styles.listPane, split ? [styles.splitList, { borderRightColor: theme.divider }] : styles.fill]}>
      <View style={[styles.header, { backgroundColor: theme.rail }]}>
        {onBack ? <WorkspaceIconButton palette={palette} rail name="arrow-back" title={t('Back')}
          onPress={onBack} /> : <View style={styles.spacer} />}
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: theme.railInk }]}>
          {t('Threads')}{unreadTotal > 0 ? ` (${unreadTotal})` : ''}
        </Text>
        <WorkspaceIconButton palette={palette} rail name="done-all" title={t('Mark all as read')}
          disabled={markingAll || unreadTotal === 0} onPress={() => { void markAllRead() }} />
      </View>
      <View style={[styles.filterBar, workspaceDivider(palette)]}>
        <WorkspaceText palette={palette}>{t('Only unread')}</WorkspaceText>
        <Switch accessibilityLabel={t('Only unread')} value={unreadOnly} onValueChange={setUnreadOnly}
          thumbColor={unreadOnly ? theme.accent : theme.muted}
          trackColor={{ true: theme.selection, false: theme.divider }} />
      </View>
      <FlatList
        data={rows}
        keyExtractor={item => text(item.rootMessageId) || text(item.threadId)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: dockClearance + 16 }}
        refreshControl={<RefreshControl refreshing={pending && loaded} onRefresh={() => { void load() }} />}
        ListHeaderComponent={<WorkspaceStatus palette={palette} problem={problem}
          retry={problem ? () => { void load() } : undefined} pending={!loaded && !problem} />}
        ListEmptyComponent={loaded && !problem
          ? <WorkspaceStatus palette={palette} empty={t(unreadOnly ? 'All caught up' : 'No thread activity yet')} />
          : null}
        ListFooterComponent={nextCursor
          ? <ChatButton palette={palette} title={t('Load more')} disabled={pending}
            onPress={() => { void load(nextCursor) }} />
          : null}
        renderItem={({ item }) => {
          const root = text(item.rootMessageId)
          const channelLabel = text(item.channelLabel)
          const threadTitle = text(item.threadTitle)
          const latest = record(item.latestReply)
          const rootMsg = record(item.root)
          const author = label(record(latest.author))
          const preview = text(latest.content) || text(rootMsg.content)
          const count = number(item.replyCount)
          const unread = item.unread === true
          const active = selected?.threadId === text(item.threadId)
            && (selected?.rootMessageId ?? '') === (threadTitle ? '' : root)
          const time = formatMailTimestamp(text(latest.createdAt) || text(rootMsg.createdAt), palette.language)
          return (
            <Pressable accessibilityRole="button" onPress={() => openRow(item)}
              android_ripple={{ color: theme.controlPressed }}
              style={[styles.row, workspaceDivider(palette), active && { backgroundColor: theme.selection }]}>
              <View style={styles.dotCol}>
                <View style={[styles.dot, { backgroundColor: unread ? theme.accent : 'transparent' }]} />
              </View>
              <View style={styles.rowBody}>
                <View style={styles.topLine}>
                  <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.ink }, unread && styles.bold]}>
                    {threadTitle || `#${channelLabel}`}
                  </Text>
                  <Text style={[styles.time, { color: theme.muted }]}>{time}</Text>
                </View>
                <Text numberOfLines={1} style={[styles.meta, { color: theme.muted }]}>
                  {threadTitle ? `#${channelLabel} · ` : ''}{author ? `${author} · ` : ''}
                  {t(count === 1 ? '%lld reply' : '%lld replies', count)}
                </Text>
                {preview ? <Text numberOfLines={2} style={[styles.preview, { color: theme.muted }]}>
                  {preview}
                </Text> : null}
              </View>
              {unread ? (
                <WorkspaceIconButton palette={palette} name="done" title={t('Mark as read')}
                  disabled={markingRows.has(root)} onPress={() => { void markRowRead(item) }} />
              ) : null}
            </Pressable>
          )
        }}
      />
    </View>
  )

  const detailPane = selected ? (
    <View style={styles.fill}>
      <View style={[styles.header, { backgroundColor: theme.rail }]}>
        {!split ? <WorkspaceIconButton palette={palette} rail name="arrow-back" title={t('Back')}
          onPress={() => setSelected(null)} /> : <View style={styles.spacer} />}
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: theme.railInk }]}>
          {selected.title}
        </Text>
        <WorkspaceIconButton palette={palette} rail name="open-in-new" title={t('Open in Channels')}
          onPress={() => action('navigate', roomThreadPath(
            urlId(selected.channelId), urlId(selected.threadId),
            selected.rootMessageId ? urlId(selected.rootMessageId) : undefined,
          ))} />
      </View>
      <View style={[styles.fill, { paddingBottom: dockClearance }]}>
        {selectedChannel ? (
          <ChatForeground.Provider value={true}>
            <AndroidConversation api={api} channel={selectedChannel} threadId={selected.threadId}
              rootId={selected.rootMessageId} palette={palette} action={action}
              agents={directory.agents} people={directory.people} />
          </ChatForeground.Provider>
        ) : <WorkspaceStatus palette={palette} empty={t('Conversation unavailable')} />}
      </View>
    </View>
  ) : (
    <View style={[styles.emptyDetail, { backgroundColor: theme.surface }]}>
      <MaterialIcons name="forum" size={38} color={theme.muted} />
      <WorkspaceText palette={palette} muted>{t('Select a conversation')}</WorkspaceText>
    </View>
  )

  if (!split) {
    return <View style={[styles.fill, { backgroundColor: theme.surface }]}>
      {selected ? detailPane : listPane}
    </View>
  }

  return (
    <View style={[styles.splitRoot, { backgroundColor: theme.surface }]}>
      {listPane}
      <View style={styles.fill}>{detailPane}</View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  splitRoot: { flex: 1, flexDirection: 'row' },
  listPane: { minWidth: 0 },
  splitList: { width: 340, borderRightWidth: StyleSheet.hairlineWidth },
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 6 },
  headerTitle: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  spacer: { width: 44 },
  filterBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingVertical: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 10, gap: 6 },
  dotCol: { width: 14, alignItems: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  topLine: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  rowTitle: { flex: 1, fontSize: 15 },
  bold: { fontWeight: '700' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  meta: { fontSize: 12 },
  preview: { fontSize: 13 },
  emptyDetail: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
})
