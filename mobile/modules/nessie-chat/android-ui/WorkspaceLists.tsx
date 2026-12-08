import { useRef, useState } from 'react'
import { FlatList, RefreshControl, StyleSheet, Switch, Text, View } from 'react-native'

import { UnreadMessageBindings, type UnreadMessageModel } from '../catalogue.generated'
import { ChannelRowAvatar } from './ChatAvatar'
import { AndroidConversation } from './Conversation'
import { ChatAttachment } from './ConversationMedia'
import { chatText } from './strings'
import {
  byChannel, byId, byRoot, label, number, record, roomAgent, roomPerson, roomThreadPath, text, urlId, useWorkspaceFeed,
  type ChatRecord, type Directory, type WorkspaceProps,
} from './workspace-data'
import {
  ChatButton, colors, WorkspaceInput, WorkspaceRow, WorkspaceStatus, WorkspaceText, workspaceDivider, workspaceStyles,
} from './WorkspacePrimitives'

const units: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400], ['hour', 3_600], ['minute', 60], ['second', 1],
]

function recentTime(timestamp: unknown, language: string | undefined): string {
  const parsed = Date.parse(text(timestamp))
  if (!Number.isFinite(parsed)) return ''
  const elapsed = Math.round((parsed - Date.now()) / 1000)
  const [unit, seconds] = units.find(([, size]) => Math.abs(elapsed) >= size) ?? ['second', 1]
  try {
    return new Intl.RelativeTimeFormat(language || 'en', { style: 'short', numeric: 'auto' })
      .format(Math.round(elapsed / seconds), unit)
  } catch {
    return new Date(parsed).toLocaleDateString()
  }
}

export function ConversationAccessory({ palette, timestamp, count }: {
  palette: Record<string, string>; timestamp: unknown; count: number
}) {
  const theme = colors(palette)
  const time = recentTime(timestamp, palette.language)
  return <View style={styles.accessory}>
    {time ? <Text style={{ color: theme.muted, fontSize: 12 }}>{time}</Text> : null}
    {count > 0 && <Text style={[styles.count, { color: theme.ink, backgroundColor: theme.selection }]}>
      {count.toLocaleString(palette.language || 'en')}
    </Text>}
  </View>
}

export function AndroidInbox({ api, directory, palette, action, unreadMessages }: WorkspaceProps & {
  directory: Directory; unreadMessages: boolean
}) {
  const t = (key: string) => chatText(palette, key)
  const theme = colors(palette)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [markError, setMarkError] = useState<unknown>()
  const [marking, setMarking] = useState<ReadonlySet<string>>(new Set())
  const inFlight = useRef(new Set<string>())
  const path = unreadMessages ? '/api/channels/unread' : '/api/threads/activity' + (unreadOnly ? '?unread=true' : '')
  const feed = useWorkspaceFeed(api, path, false, unreadMessages ? byChannel : byRoot)

  const markRead = async (row: ChatRecord) => {
    const root = byRoot(row)
    if (!root || inFlight.current.has(root)) return
    inFlight.current.add(root)
    setMarking(new Set(inFlight.current))
    setMarkError(undefined)
    try {
      const lastReadMessageId = byId(record(row.latestReply))
      await api.request('/api/threads/' + urlId(row.threadId) + '/read', 'POST', {
        rootMessageId: root, ...(lastReadMessageId ? { lastReadMessageId } : {}),
      })
      await feed.load()
    } catch (error) {
      setMarkError(error)
    } finally {
      inFlight.current.delete(root)
      setMarking(new Set(inFlight.current))
    }
  }

  return <View style={workspaceStyles.fill}>
    {!unreadMessages && <View style={[workspaceStyles.pad, workspaceDivider(palette), styles.filter]}>
      <WorkspaceText palette={palette}>{t('Only unread replies')}</WorkspaceText>
      <Switch accessibilityLabel={t('Only unread replies')} value={unreadOnly} onValueChange={setUnreadOnly}
        thumbColor={unreadOnly ? theme.accent : theme.muted}
        trackColor={{ true: theme.selection, false: theme.divider }} />
    </View>}
    <FlatList data={feed.rows} keyExtractor={unreadMessages ? byChannel : byRoot}
      refreshControl={<RefreshControl refreshing={feed.pending && feed.loaded}
        onRefresh={() => { void feed.load() }} />}
      ListHeaderComponent={<WorkspaceStatus palette={palette} problem={feed.problem ?? markError}
        retry={feed.problem ? () => { void feed.load() } : undefined}
        pending={!feed.loaded} />}
      ListEmptyComponent={feed.loaded && !feed.problem
        ? <WorkspaceStatus palette={palette}
          empty={t(unreadMessages ? 'No unread messages' : 'No thread activity yet')} />
        : null}
      ListFooterComponent={feed.cursor
        ? <ChatButton palette={palette} title={t('Load more')} disabled={feed.pending}
          onPress={() => { void feed.load(feed.cursor ?? undefined) }} />
        : null}
      renderItem={({ item }) => {
        if (unreadMessages) {
          const latest = record(item.latestMessage)
          const preview = latest.restricted ? t('Restricted message') : latest.deleted ? t('Message deleted')
            : text(latest.content) || t('New message')
          const model: UnreadMessageModel = {
            channelLabel: text(item.channelLabel), preview,
            createdAt: text(latest.createdAt), unreadCount: number(item.unreadCount),
          }
          const bindings = UnreadMessageBindings
          const channel = directory.channels.find(room => room.id === byChannel(item))
          return <WorkspaceRow palette={palette} title={model[bindings.rowTitle]} preview={model[bindings.rowPreview]}
            leading={channel ? <ChannelRowAvatar api={api} palette={palette} channel={channel}
              agent={roomAgent(directory, channel)} person={roomPerson(directory, channel)} /> : undefined}
            bold accessory={<ConversationAccessory palette={palette} timestamp={model[bindings.relativeTime]}
              count={model[bindings.unreadBadge]} />}
            onPress={() => action('navigate', text(item.href))} />
        }
        const channel = directory.channels.find(room => room.id === item.channelId)
        const channelLabel = (channel?.type === 'standard' ? '#' : '') + text(item.channelLabel)
        const title = text(item.threadTitle)
        const conversation = roomThreadPath(urlId(item.channelId), urlId(item.threadId))
        const replies = conversation + '/replies/' + urlId(item.rootMessageId)
        const count = number(item.replyCount)
        return <View style={[workspaceDivider(palette), styles.activity]}>
          <WorkspaceRow palette={palette} title={title || channelLabel} preview={title ? channelLabel : undefined} bold
            onPress={() => action('navigate', title ? conversation : replies)} />
          <View style={[styles.activityActions, workspaceStyles.pad]}>
            <ChatButton palette={palette} title={chatText(palette, count === 1 ? '%lld reply' : '%lld replies', count)}
              onPress={() => action('navigate', replies)} icon="chat-bubble-outline" compact />
            {item.unread === true && <ChatButton palette={palette} title={t('Mark read')} compact
              disabled={marking.has(byRoot(item))} onPress={() => { void markRead(item) }} />}
          </View>
          {channel ? <AndroidConversation api={api} channel={channel} threadId={text(item.threadId)}
            rootId={byRoot(item)} palette={palette} action={action}
            agents={directory.agents} people={directory.people} inline />
            : <View style={[workspaceStyles.pad, workspaceStyles.stack]}>
              {[record(item.root), record(item.latestReply)].map((message, index) => {
                const content = message.restricted ? t('Restricted message')
                  : message.deletedAt ? t('Message deleted') : text(message.content)
                return content ? <WorkspaceText key={byId(message) || index} palette={palette}>{content}</WorkspaceText>
                  : null
              })}
            </View>}
        </View>
      }} />
  </View>
}

const inspectionSuffix = { files: '/files', search: '/messages/search' }

export function AndroidChannelDetails({ api, channel, kind, palette, action }: WorkspaceProps & {
  channel: ChatRecord; kind: 'files' | 'info' | 'search'
}) {
  const t = (key: string) => chatText(palette, key)
  const [query, setQuery] = useState('')
  const [jumpError, setJumpError] = useState<unknown>()
  const channelPath = '/api/channels/' + urlId(channel.id)
  const search = kind === 'search'
  const activeQuery = query.trim()
  const path = kind === 'info' || (search && !activeQuery) ? null
    : channelPath + inspectionSuffix[kind] + (search ? '?query=' + encodeURIComponent(activeQuery) : '')
  const feed = useWorkspaceFeed(api, path, true, byId, search ? 250 : 0)
  const jumpRequest = useRef<symbol | null>(null)

  const openResult = async (row: ChatRecord) => {
    const thread = urlId(row.threadId)
    const id = urlId(row.id)
    if (!thread || !id) return
    const request = Symbol()
    jumpRequest.current = request
    setJumpError(undefined)
    try {
      const data = await api.get('/api/threads/' + thread + '/messages/' + id)
      if (jumpRequest.current !== request) return
      const root = urlId(record(record(data).message).rootMessageId)
      const target = roomThreadPath(urlId(channel.id), thread, root)
      action('navigate', target + '?message=' + id)
    } catch (error) {
      if (jumpRequest.current === request) setJumpError(error)
    }
  }

  if (kind === 'info') return <View style={[workspaceStyles.pad, workspaceStyles.stack]}>
    <WorkspaceText palette={palette} muted>{t('Name')}</WorkspaceText>
    <WorkspaceText palette={palette} heading>{label(channel)}</WorkspaceText>
    {text(channel.description) ? <WorkspaceText palette={palette}>{text(channel.description)}</WorkspaceText> : null}
    {text(channel.topic) ? <WorkspaceText palette={palette}>{text(channel.topic)}</WorkspaceText> : null}
  </View>

  return <View style={workspaceStyles.fill}>
    {search && <View style={workspaceStyles.pad}><WorkspaceInput palette={palette} value={query}
      onChangeText={value => { jumpRequest.current = null; setJumpError(undefined); setQuery(value) }}
      accessibilityLabel={t('Search messages')} placeholder={t('Search messages')} returnKeyType="search" /></View>}
    <FlatList data={feed.rows} keyExtractor={byId} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={path ? <WorkspaceStatus palette={palette} problem={feed.problem ?? jumpError}
        retry={feed.problem ? () => { void feed.load() } : undefined} pending={!feed.loaded} /> : undefined}
      ListEmptyComponent={feed.loaded && !feed.problem
        ? <WorkspaceStatus palette={palette} empty={t(search ? 'No matching messages' : 'No files yet')} />
        : null}
      ListFooterComponent={feed.cursor
        ? <ChatButton palette={palette} title={t('Load more')} disabled={feed.pending}
          onPress={() => { void feed.load(feed.cursor ?? undefined) }} />
        : null}
      renderItem={({ item }) => search
        ? <WorkspaceRow palette={palette} title={text(item.authorName)} preview={text(item.snippet)}
          onPress={() => { void openResult(item) }} />
        : <View style={workspaceStyles.pad}><ChatAttachment api={api} file={item} palette={palette}
          onOpenInWeb={() => action('present-web')} /></View>}
    />
  </View>
}

const styles = StyleSheet.create({
  accessory: { alignItems: 'flex-end', gap: 5 },
  count: { minWidth: 22, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 12,
    overflow: 'hidden', textAlign: 'center', fontWeight: '600', fontSize: 12, fontVariant: ['tabular-nums'] },
  filter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  activity: { paddingBottom: 7 },
  activityActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
})
