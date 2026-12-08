import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native'

import { ConversationSummaryBindings, type ConversationSummaryModel } from '../catalogue.generated'
import { AndroidThreadsInboxScreen } from './AndroidThreadsInboxScreen'
import { AndroidUnreadTriageScreen } from './AndroidUnreadTriageScreen'
import { AndroidConversation } from './Conversation'
import { composerDraftKey, newMessageKey, readComposerDraft, useComposerDraft } from './ConversationDraft'
import { AndroidChannelsInboxMenu } from './mail/AndroidInboxMenuSection'
import { AndroidMailWorkspace } from './mail/AndroidMailWorkspace'
import { chatText } from './strings'
import {
  byId, label, number, readDirectory, record, records, roomAgent, roomThreadPath, text, urlId,
  useWorkspaceFeed, workspaceLocation,
  type ChatRecord, type Directory, type WorkspaceProps,
} from './workspace-data'
import { AndroidChannelDetails, ConversationAccessory } from './WorkspaceLists'
import {
  ChatButton, colors, workspaceDivider, WorkspaceGroup, WorkspaceIconButton, WorkspaceInput,
  WorkspaceRow, WorkspaceSheet, WorkspaceStatus, workspaceStyles,
} from './WorkspacePrimitives'
import { AndroidAccountSheet, AndroidCreationSheet } from './WorkspaceSheets'

type Choice = { id: string; label: string; selected?: boolean; run: () => void }

function WorkspaceFrame({ palette, action, title, children, menu = [], showBack = true }: {
  palette: Record<string, string>; action: WorkspaceProps['action']; title: string
  children: ReactNode; menu?: Choice[]; showBack?: boolean
}) {
  const t = (key: string) => chatText(palette, key)
  const theme = colors(palette)
  const [more, setMore] = useState(false)
  return <View style={[workspaceStyles.fill, { backgroundColor: theme.surface }]} testID="nessie.native.chat">
    <View style={[styles.header, { backgroundColor: theme.rail }]}>
      {showBack ? <WorkspaceIconButton palette={palette} rail name="arrow-back" title={t('Back')}
        onPress={() => action('back')} /> : <View style={styles.headerSpacer} />}
      <Text accessibilityRole="header" style={[styles.headerTitle, { color: theme.railInk }]}
        numberOfLines={1}>{title}</Text>
      {menu.length ? <WorkspaceIconButton palette={palette} rail name="more-vert" title={t('More actions')}
        onPress={() => setMore(true)} /> : <View style={styles.headerSpacer} />}
    </View>
    <View style={workspaceStyles.fill}>{children}</View>
    {more && <WorkspaceSheet palette={palette} title={t('More actions')} onClose={() => setMore(false)}>
      <WorkspaceGroup palette={palette}>
        {menu.map(choice => <ChatButton key={choice.id} palette={palette} title={choice.label}
          selected={choice.selected} row onPress={() => { setMore(false); choice.run() }} />)}
      </WorkspaceGroup>
    </WorkspaceSheet>}
  </View>
}

type RoomDirectory = { directory: Directory; channel: ChatRecord; updateIdentity: (me: ChatRecord) => void }

function workspaceMenu(
  props: WorkspaceProps, context: RoomDirectory | undefined, threadId: string | undefined,
  onStarError: (error: unknown) => void, openWeb: () => void,
): Choice[] {
  const { api, palette, action } = props
  const t = (key: string) => chatText(palette, key)
  const openInWeb = { id: 'web', label: t('Open in web'), run: openWeb }
  if (!context) return [openInWeb]
  const { directory, channel, updateIdentity } = context
  const room = '/channels/' + urlId(channel.id)
  const starred = records(record(record(directory.me.user).preferences).starred)
  const isStarred = starred.some(entry => entry.id === channel.id && entry.type === 'channel')
  const star = async () => {
    onStarError(undefined)
    const next = starred.filter(item => item.id && item.type && !(item.id === channel.id && item.type === 'channel'))
      .map(item => ({ id: text(item.id), type: text(item.type) }))
    if (!isStarred) next.push({ id: byId(channel), type: 'channel' })
    try {
      const me = await api.request('/api/auth/me/preferences', 'PATCH', { starred: next })
      updateIdentity(record(me))
    } catch (error) {
      onStarError(error)
    }
  }
  return [
    { id: 'star', label: t(isStarred ? 'Remove from Starred' : 'Add to Starred'), run: () => { void star() } },
    { id: 'search', label: t('Search messages'), run: () => action('navigate', room + '/search') },
    ...(record(directory.assistant.channel).id !== channel.id && channel.scope !== 'clients' ? [{
      id: 'info', label: t('Channel information'),
      run: () => action('navigate', room + (threadId ? '/threads/' + urlId(threadId) : '') + '/info'),
    }] : []),
    openInWeb,
  ]
}

function useDirectory(api: WorkspaceProps['api'], problemLabel: string) {
  const [directory, setDirectory] = useState<Directory>()
  const [problem, setProblem] = useState<unknown>()
  const active = useRef<symbol | null>(null)
  const load = useCallback(async () => {
    const request = Symbol()
    active.current = request
    setProblem(undefined)
    try {
      const next = await readDirectory(api, problemLabel)
      if (active.current === request) setDirectory(next)
    } catch (error) {
      if (active.current === request) setProblem(error)
    }
  }, [api, problemLabel])
  useEffect(() => {
    void load()
    return () => { active.current = null }
  }, [load])
  const updateIdentity = (me: ChatRecord) =>
    setDirectory(current => current ? { ...current, me } : current)
  return { directory, problem, load, updateIdentity }
}

function sectionOptions({ api, palette, action }: WorkspaceProps, channel: ChatRecord): Choice[] {
  const controls = records(record(api.sections).controls)
  const out = controls.flatMap(control => {
    const id = byId(control)
    return id ? [{
      id, label: label(control), selected: control.selected === true, run: () => action('channel-section', id),
    }] : []
  })
  if (out.length) return out
  return [
    { id: 'messages', label: chatText(palette, 'Messages'), selected: true, run: () => {} },
    { id: 'files', label: chatText(palette, 'Files'), run: () => action('navigate', '/channels/' + urlId(channel.id) + '/files') },
  ]
}

function AndroidRoom(props: WorkspaceProps & RoomDirectory & { threadId?: string; rootId?: string }) {
  const { api, palette, action, directory, channel, threadId, rootId } = props
  const agent = threadId ? undefined : roomAgent(directory, channel)
  const thread = threadId ?? text(channel.defaultThreadId)
  const draftKey = agent ? 'agent-home/' + byId(channel) : composerDraftKey(byId(channel), thread, rootId)
  const draft = useComposerDraft(api, draftKey)
  const [starError, setStarError] = useState<unknown>()
  const [sections, setSections] = useState(false)
  const t = (key: string) => chatText(palette, key)
  const title = rootId ? t('Thread') : (agent ? label(agent) : label(channel)) || t('Messages')
  const choose = () => setSections(true)
  const openWeb = () => {
    const current = draft[0]
    if (!current.text && !current.attachments.length) { action('present-web'); return }
    Alert.alert(t('Open in web'), t('Your draft stays in the app.'), [
      { text: t('Cancel'), style: 'cancel' }, { text: t('Open in web'), onPress: () => action('present-web') },
    ], { cancelable: true })
  }
  const choices = sectionOptions(props, channel)
  return <WorkspaceFrame palette={palette} action={action} title={title}
    menu={workspaceMenu(props, props, threadId, setStarError, openWeb)}>
    <WorkspaceStatus palette={palette} problem={starError} />
    {agent ? <AgentChatHome {...props} agent={agent} draft={draft} draftKey={draftKey}
      openSections={records(record(api.sections).controls).length ? choose : undefined} />
      : thread ? <AndroidConversation api={api} channel={channel} threadId={thread} rootId={rootId}
        palette={palette} action={action} agents={directory.agents} people={directory.people} openSections={choose} />
        : <WorkspaceStatus palette={palette} empty={t('Conversation unavailable')} />}
    {sections && <WorkspaceSheet palette={palette} title={t('Messages')} onClose={() => setSections(false)}>
      <WorkspaceGroup palette={palette}>
        {choices.map(choice => <ChatButton key={choice.id} palette={palette} title={choice.label}
          selected={choice.selected} row onPress={() => { setSections(false); choice.run() }} />)}
      </WorkspaceGroup>
    </WorkspaceSheet>}
  </WorkspaceFrame>
}

function AgentChatHome({ api, palette, action, channel, agent, draft, draftKey, openSections }: WorkspaceProps & {
  channel: ChatRecord; agent: ChatRecord; draft: ReturnType<typeof useComposerDraft>
  draftKey: string; openSections?: () => void
}) {
  const t = (key: string) => chatText(palette, key)
  const [composer, update] = draft
  const theme = colors(palette)
  const [sendError, setSendError] = useState<unknown>()
  const endpoint = '/api/agents/' + urlId(agent.id) + '/conversations'
  const feed = useWorkspaceFeed(api, endpoint + '?channelId=' + urlId(channel.id), true, byId)
  const go = (id: string) => action('navigate', roomThreadPath(urlId(channel.id), urlId(id)))
  const send = async () => {
    const current = readComposerDraft(api, draftKey)
    if (current.sending || !current.text.trim()) return
    const messageKey = current.messageKey || newMessageKey()
    if (!messageKey) { setSendError(new Error(t('Try again'))); return }
    const message = current.text
    update({ ...current, sending: true, messageKey })
    setSendError(undefined)
    try {
      const result = await api.request(endpoint, 'POST', {
        channelId: byId(channel), message, clientMessageId: messageKey,
      })
      const id = byId(record(record(result).conversation))
      if (!id) throw new Error(t('Try again'))
      update(draft => draft.messageKey === messageKey ? { ...draft, text: '', messageKey: '' } : draft)
      go(id)
    } catch (error) {
      setSendError(error)
    } finally {
      update(draft => ({ ...draft, sending: false }))
    }
  }

  return <View style={workspaceStyles.fill}>
    {openSections && <View style={[workspaceStyles.pad, workspaceDivider(palette)]}>
      <ChatButton palette={palette} title={t('Messages')} icon="expand-more" onPress={openSections} />
    </View>}
    <FlatList data={feed.rows} keyExtractor={byId} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={feed.pending && feed.loaded}
        onRefresh={() => { void feed.load() }} />}
      ListHeaderComponent={<WorkspaceStatus palette={palette} problem={feed.problem}
        retry={feed.problem ? () => { void feed.load() } : undefined} pending={!feed.loaded} />}
      ListEmptyComponent={feed.loaded && !feed.problem
        ? <WorkspaceStatus palette={palette} empty={t('No conversations yet')} /> : null}
      ListFooterComponent={feed.cursor
        ? <ChatButton palette={palette} title={t('Load more')} disabled={feed.pending}
          onPress={() => { void feed.load(feed.cursor ?? undefined) }} />
        : null}
      renderItem={({ item }) => {
        const model: ConversationSummaryModel = {
          title: item.titleIsDefault ? t('New conversation') : text(item.title),
          preview: text(record(item.activeRun).progressLine) || text(item.lastMessagePreview) || t('No messages yet'),
          unreadCount: number(item.unreadCount),
        }
        const bindings = ConversationSummaryBindings
        return <WorkspaceRow palette={palette} title={model[bindings.rowTitle]} preview={model[bindings.rowPreview]}
          bold={model.unreadCount > 0} accessory={<ConversationAccessory palette={palette}
            count={model[bindings.unreadBadge]} timestamp={item.lastActivityAt} />} onPress={() => go(byId(item))} />
      }} />
    <WorkspaceStatus palette={palette} problem={sendError} />
    <View style={[workspaceStyles.pad, styles.composer,
      { backgroundColor: theme.controlSurface, borderTopColor: theme.divider }]}>
      <WorkspaceInput palette={palette} style={workspaceStyles.fill} multiline editable={!composer.sending}
        accessibilityLabel={t('Start a conversation')} placeholder={t('Start a conversation')}
        value={composer.text} onChangeText={value => update(current => ({
          ...current, text: value,
        }))} />
      <WorkspaceIconButton palette={palette} title={t('Send message')} emphasis name="arrow-upward"
        onPress={() => { void send() }} disabled={composer.sending || !composer.text.trim()} />
    </View>
  </View>
}

function WorkspaceDirectory(props: WorkspaceProps) {
  const { api, palette, action, address } = props
  const t = (key: string) => chatText(palette, key)
  const activeAddress = address ?? api.path
  const location = workspaceLocation(activeAddress)
  const { directory, problem, load, updateIdentity } = useDirectory(api, t('Your team changed. Reopen Channels.'))
  const [starError, setStarError] = useState<unknown>()
  const dockClearance = Math.max(0, Number(palette.clearance) || 0)
  const inboxRoute = location.kind === 'inbox' ? location.route : undefined
  const title = inboxRoute?.kind === 'threads' ? t('Threads')
    : inboxRoute?.kind === 'unread' ? t('Unread messages')
      : location.kind === 'channels' ? t('Channels') : location.kind === 'files' ? t('Files')
        : location.kind === 'search' ? t('Search messages') : location.kind === 'info' ? t('Channel information')
          : t('Messages')
  const channel = 'channelId' in location ? directory?.channels.find(room => room.id === location.channelId) : undefined
  const context = directory && channel ? { directory, channel, updateIdentity } : undefined
  const openWeb = () => action('present-web')
  if (location.kind === 'room' && context) return <AndroidRoom {...props} {...context}
    threadId={location.threadId} rootId={location.rootId} />
  if (directory && inboxRoute?.kind === 'threads') {
    return <AndroidThreadsInboxScreen api={api} directory={directory} palette={palette} action={action}
      initialUnreadOnly={inboxRoute.unreadOnly} initialThreadId={inboxRoute.focusedThreadId}
      dockClearance={dockClearance} onBack={() => action('back')} />
  }
  if (directory && inboxRoute?.kind === 'unread') {
    return <AndroidUnreadTriageScreen api={api} directory={directory} palette={palette} action={action}
      initialScope={inboxRoute.triageScope} initialProjectId={inboxRoute.projectId}
      initialChannelId={inboxRoute.focusedChannelId} dockClearance={dockClearance} onBack={() => action('back')} />
  }

  return <WorkspaceFrame palette={palette} action={action} title={title}
    showBack={location.kind !== 'channels'} menu={workspaceMenu(props, context, undefined, setStarError, openWeb)}>
    <WorkspaceStatus palette={palette} problem={problem ?? starError}
      retry={problem ? () => { void load() } : undefined} pending={!directory} />
    {channel && (location.kind === 'files' || location.kind === 'info' || location.kind === 'search')
      && <AndroidChannelDetails {...props} channel={channel} kind={location.kind} />}
    {directory && 'channelId' in location && !channel
      && <WorkspaceStatus palette={palette} empty={t('Conversation unavailable')} />}
    {directory && location.kind === 'channels' && <AndroidChannelsInboxMenu api={api} directory={directory}
      palette={palette} activePath={activeAddress} onNavigate={to => action('navigate', to)}
      onCreate={kind => action('navigate', kind === 'message' ? '/channels/new' : `/compose/${kind}`)} />}
  </WorkspaceFrame>
}

export function AndroidWorkspace(props: WorkspaceProps) {
  const { api, palette, action, address } = props
  const location = workspaceLocation(address ?? api.path)
  const owner = api.owner
  if (location.kind === 'account') return <AndroidAccountSheet key={owner} {...props} />
  if (location.kind === 'creation') return <AndroidCreationSheet key={owner} {...props} form={location.form} />
  if (location.kind === 'web') return <ChatButton palette={palette}
    title={chatText(palette, 'Open in web')} onPress={() => action('present-web')} />
  if (location.kind === 'inbox' && (location.route.kind === 'mail' || location.route.kind === 'compose')) {
    return <AndroidMailWorkspace key={owner} api={api} palette={palette} initialRoute={location.route}
      dockClearance={Math.max(0, Number(palette.clearance) || 0)}
      onBack={() => action('back')} onNavigate={to => action('navigate', to)} />
  }
  return <WorkspaceDirectory key={owner} {...props} />
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 6 },
  headerTitle: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  headerSpacer: { width: 44 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
})
