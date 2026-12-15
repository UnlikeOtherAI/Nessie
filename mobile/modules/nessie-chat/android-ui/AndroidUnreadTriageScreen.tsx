import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BackHandler, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View,
} from 'react-native'
import { AndroidConversation } from './Conversation'
import { string as text } from './conversation-model'
import { ChatForeground } from './foreground'
import { hapticSelection } from './mail/mailAttachmentBridge'
import { mailText } from './mail/mailStrings'
import {
  formatMailTimestamp, parseChannelsInboxUnread,
  type ChannelsInboxUnreadChannel, type ChannelsInboxUnreadResponse,
} from './mail/mailTypes'
import type { ChatSession } from './session'
import { waitForChatRetry } from './useTranscript'
import {
  ChatButton, colors, workspaceDivider, WorkspaceIconButton, WorkspaceStatus, WorkspaceText,
} from './WorkspacePrimitives'
import { byId, urlId, type Directory } from './workspace-data'

type TriageScope = 'all' | 'project' | 'direct' | 'shared'
type QueueRow =
  | { kind: 'section'; id: string; title: string; count: number; onMarkAll: () => void }
  | { kind: 'channel'; id: string; item: ChannelsInboxUnreadChannel }

const emptySummary: ChannelsInboxUnreadResponse = {
  projects: [], direct: [], shared: [],
  projectsUnreadTotal: 0, directUnreadTotal: 0, sharedUnreadTotal: 0, threadsUnreadTotal: 0,
}

export function AndroidUnreadTriageScreen({
  api, directory, palette, action, initialScope = 'all', initialProjectId,
  initialChannelId, dockClearance = 0, onBack,
}: {
  api: ChatSession; directory: Directory; palette: Record<string, string>
  action: (id: string, value?: string) => void
  initialScope?: TriageScope; initialProjectId?: string; initialChannelId?: string
  dockClearance?: number; onBack?: () => void
}) {
  const t = useCallback((key: string, ...args: Array<string | number>) => mailText(palette, key, ...args), [palette])
  const theme = colors(palette)
  const { width } = useWindowDimensions()
  const split = width >= 600
  const [scope, setScope] = useState<TriageScope>(initialScope)
  const [projectId, setProjectId] = useState<string | undefined>(initialProjectId)
  const [summary, setSummary] = useState<ChannelsInboxUnreadResponse>(emptySummary)
  const [loaded, setLoaded] = useState(false)
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<unknown>()
  const [markingAll, setMarkingAll] = useState(false)
  const [selected, setSelected] = useState<ChannelsInboxUnreadChannel | null>(null)
  const eventCursor = useRef('')

  useEffect(() => {
    setScope(initialScope)
    setProjectId(initialProjectId)
  }, [initialScope, initialProjectId])

  const load = useCallback(async () => {
    setPending(true)
    setProblem(undefined)
    try {
      const data = await api.get('/api/v1/messaging/channels/inbox/unread')
      setSummary(parseChannelsInboxUnread(data))
      setLoaded(true)
    } catch (error) {
      setProblem(error)
    } finally {
      setPending(false)
    }
  }, [api])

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

  const markRead = useCallback(async (
    input: { scope: 'project'; projectId: string } | { scope: 'channel'; channelId: string }
      | { scope: 'direct' } | { scope: 'shared' },
  ) => {
    hapticSelection()
    try {
      await api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', input)
      await load()
      if (input.scope === 'channel' && selected?.channelId === input.channelId) {
        setSelected(null)
      }
    } catch (error) {
      setProblem(error)
    }
  }, [api, load, selected?.channelId])

  const queueRows = useMemo<QueueRow[]>(() => {
    const out: QueueRow[] = []
    if (scope === 'all' || scope === 'project') {
      const filteredProjects = projectId
        ? summary.projects.filter(proj => proj.projectId === projectId && proj.unreadCount > 0)
        : summary.projects.filter(proj => proj.unreadCount > 0)
      for (const proj of filteredProjects) {
        out.push({
          kind: 'section',
          id: `sec:project:${proj.projectId}`,
          title: proj.name,
          count: proj.unreadCount,
          onMarkAll: () => { void markRead({ scope: 'project', projectId: proj.projectId }) },
        })
        for (const ch of proj.channels) {
          out.push({ kind: 'channel', id: `ch:${proj.projectId}:${ch.channelId}`, item: ch })
        }
      }
    }
    if ((scope === 'all' || scope === 'direct') && summary.direct.length > 0) {
      out.push({
        kind: 'section',
        id: 'sec:direct',
        title: t('Direct'),
        count: summary.directUnreadTotal,
        onMarkAll: () => { void markRead({ scope: 'direct' }) },
      })
      for (const ch of summary.direct) {
        out.push({ kind: 'channel', id: `ch:direct:${ch.channelId}`, item: ch })
      }
    }
    if ((scope === 'all' || scope === 'shared') && summary.shared.length > 0) {
      out.push({
        kind: 'section',
        id: 'sec:shared',
        title: t('Shared'),
        count: summary.sharedUnreadTotal,
        onMarkAll: () => { void markRead({ scope: 'shared' }) },
      })
      for (const ch of summary.shared) {
        out.push({ kind: 'channel', id: `ch:shared:${ch.channelId}`, item: ch })
      }
    }
    return out
  }, [markRead, projectId, scope, summary, t])

  const channelItems = useMemo(
    () => queueRows
      .filter((row): row is Extract<QueueRow, { kind: 'channel' }> => row.kind === 'channel')
      .map(r => r.item),
    [queueRows],
  )

  useEffect(() => {
    if (initialChannelId) {
      const match = channelItems.find(item => item.channelId === initialChannelId)
      if (match) setSelected(match)
      return
    }
    if (split && !selected && channelItems.length > 0) {
      setSelected(channelItems[0]!)
    }
  }, [channelItems, initialChannelId, selected, split])

  useEffect(() => {
    if (split) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selected) {
        setSelected(null)
        void load()
        return true
      }
      if (onBack) {
        onBack()
        return true
      }
      return false
    })
    return () => sub.remove()
  }, [load, onBack, selected, split])

  const markVisibleScopeRead = async () => {
    if (markingAll || !channelItems.length) return
    hapticSelection()
    setMarkingAll(true)
    try {
      if (scope === 'project' && projectId) {
        await api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', { scope: 'project', projectId })
      } else if (scope === 'direct') {
        await api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', { scope: 'direct' })
      } else if (scope === 'shared') {
        await api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', { scope: 'shared' })
      } else {
        await Promise.all([
          ...summary.projects.map(p => api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', {
            scope: 'project', projectId: p.projectId,
          })),
          ...(summary.directUnreadTotal > 0
            ? [api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', { scope: 'direct' })] : []),
          ...(summary.sharedUnreadTotal > 0
            ? [api.request('/api/v1/messaging/channels/inbox/mark-read', 'POST', { scope: 'shared' })] : []),
        ])
      }
      setSelected(null)
      await load()
    } catch (error) {
      setProblem(error)
    } finally {
      setMarkingAll(false)
    }
  }

  const activeProject = projectId ? summary.projects.find(p => p.projectId === projectId) : undefined
  const headerTitle = scope === 'direct' ? t('Direct')
    : scope === 'shared' ? t('Shared')
      : scope === 'project' ? (activeProject?.name ?? t('Projects'))
        : t('Unread messages')

  const selectedChannelRecord = useMemo(
    () => (selected ? directory.channels.find(c => byId(c) === selected.channelId) : undefined),
    [directory.channels, selected],
  )
  const selectedThreadId = selected?.threadId || text(selectedChannelRecord?.defaultThreadId)

  const listPane = (
    <View style={[styles.listPane, split ? [styles.splitList, { borderRightColor: theme.divider }] : styles.fill]}>
      <View style={[styles.header, { backgroundColor: theme.rail }]}>
        {onBack ? <WorkspaceIconButton palette={palette} rail name="arrow-back" title={t('Back')}
          onPress={onBack} /> : <View style={styles.spacer} />}
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: theme.railInk }]}>
          {headerTitle}
        </Text>
        <WorkspaceIconButton palette={palette} rail name="done-all" title={t('Mark all as read')}
          disabled={markingAll || channelItems.length === 0} onPress={() => { void markVisibleScopeRead() }} />
      </View>

      {!projectId ? (
        <View style={[styles.chipsRow, workspaceDivider(palette)]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsScroll}>
            {(['all', 'project', 'direct', 'shared'] as const).map(chip => {
              const activeChip = scope === chip
              const chipLabel = chip === 'all' ? t('All unread')
                : chip === 'project' ? t('Projects')
                  : chip === 'direct' ? t('Direct') : t('Shared')
              return (
                <Pressable key={chip} accessibilityRole="tab" accessibilityState={{ selected: activeChip }}
                  onPress={() => { setScope(chip); setProjectId(undefined) }}
                  style={[styles.chip, {
                    backgroundColor: activeChip ? theme.accent : theme.controlSurface,
                  }]}>
                  <Text style={[styles.chipText, { color: activeChip ? theme.onAccent : theme.ink }]}>
                    {chipLabel}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        </View>
      ) : null}

      <FlatList
        data={queueRows}
        keyExtractor={row => row.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: dockClearance + 16 }}
        refreshControl={<RefreshControl refreshing={pending && loaded} onRefresh={() => { void load() }} />}
        ListHeaderComponent={<WorkspaceStatus palette={palette} problem={problem}
          retry={problem ? () => { void load() } : undefined} pending={!loaded && !problem} />}
        ListEmptyComponent={loaded && !problem
          ? <WorkspaceStatus palette={palette} empty={t('All caught up')} />
          : null}
        renderItem={({ item: row }) => {
          if (row.kind === 'section') {
            return (
              <View style={[styles.sectionRow, workspaceDivider(palette)]}>
                <Text style={[styles.sectionTitle, { color: theme.muted }]} numberOfLines={1}>
                  {row.title} ({row.count})
                </Text>
                <ChatButton palette={palette} title={t('Mark read')} compact onPress={row.onMarkAll} />
              </View>
            )
          }
          const { item } = row
          const active = selected?.channelId === item.channelId
          return (
            <Pressable accessibilityRole="button" onPress={() => setSelected(item)}
              android_ripple={{ color: theme.controlPressed }}
              style={[styles.row, workspaceDivider(palette), active && { backgroundColor: theme.selection }]}>
              <View style={styles.rowBody}>
                <View style={styles.topLine}>
                  <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.ink }]}>{item.label}</Text>
                  <Text style={[styles.time, { color: theme.muted }]}>
                    {formatMailTimestamp(item.lastMessageAt, palette.language)}
                  </Text>
                </View>
                {item.preview ? (
                  <Text numberOfLines={2} style={[styles.preview, { color: theme.muted }]}>{item.preview}</Text>
                ) : null}
              </View>
              <Text style={[styles.badge, { backgroundColor: theme.accent, color: theme.onAccent }]}>
                {item.unreadCount}
              </Text>
              <WorkspaceIconButton palette={palette} name="done" title={t('Mark as read')}
                onPress={() => { void markRead({ scope: 'channel', channelId: item.channelId }) }} />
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
          onPress={() => { setSelected(null); void load() }} /> : <View style={styles.spacer} />}
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: theme.railInk }]}>
          {selected.label}
        </Text>
        <WorkspaceIconButton palette={palette} rail name="open-in-new" title={t('Open in Channels')}
          onPress={() => action('navigate', selected.href || `/channels/${urlId(selected.channelId)}`)} />
      </View>
      <View style={[styles.fill, { paddingBottom: dockClearance }]}>
        {selectedChannelRecord && selectedThreadId ? (
          <ChatForeground.Provider value={true}>
            <AndroidConversation api={api} channel={selectedChannelRecord} threadId={selectedThreadId}
              palette={palette} action={action} agents={directory.agents} people={directory.people} />
          </ChatForeground.Provider>
        ) : <WorkspaceStatus palette={palette} empty={t('Conversation unavailable')} />}
      </View>
    </View>
  ) : (
    <View style={[styles.emptyDetail, { backgroundColor: theme.surface }]}>
      <MaterialIcons name="mark-chat-unread" size={38} color={theme.muted} />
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
  chipsRow: { paddingVertical: 8 },
  chipsScroll: { paddingHorizontal: 12, gap: 8, flexDirection: 'row' },
  chip: { borderRadius: 100, paddingHorizontal: 14, paddingVertical: 7 },
  chipText: { fontSize: 13, fontWeight: '600' },
  sectionRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 14, paddingVertical: 6,
  },
  sectionTitle: { fontSize: 12, fontWeight: '700', flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 12, gap: 8 },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  topLine: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  rowTitle: { flex: 1, fontSize: 15, fontWeight: '700' },
  time: { fontSize: 12, fontVariant: ['tabular-nums'] },
  preview: { fontSize: 13 },
  badge: {
    borderRadius: 100, fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'],
    paddingHorizontal: 7, paddingVertical: 2,
  },
  emptyDetail: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
})
