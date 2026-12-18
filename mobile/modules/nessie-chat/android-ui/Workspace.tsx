import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Keyboard, View } from 'react-native'
import {
  nessieConfirm, NessieErrorState, NessieNotice, NessieScreen, NessieSpinner, NessieTabStrip, NessieTopBar,
} from '@nessie/mobile-ui'

import { AgentChatHome, homeDraftKey } from './AgentChatHome'
import { conversationDisplayTitle } from './agent-conversations'
import { AndroidThreadsInboxScreen } from './AndroidThreadsInboxScreen'
import { AndroidUnreadTriageScreen } from './AndroidUnreadTriageScreen'
import { AndroidConversation } from './Conversation'
import { composerDraftKey, readComposerDraft } from './ConversationDraft'
import { useMoveUpdates } from './ConversationMoveNotice'
import { chooseSection, roomSections, roomTabs, type RoomTab } from './conversation-sections'
import { ConversationTheme } from './ConversationTheme'
import { AndroidDevWorkspace } from './dev/AndroidDevWorkspace'
import { ChatForeground, useChatForeground } from './foreground'
import { AndroidChannelsInboxMenu } from './mail/AndroidInboxMenuSection'
import { AndroidMailWorkspace } from './mail/AndroidMailWorkspace'
import { chatText } from './strings'
import { useConversationActivity, useConversationRecord } from './useConversationActivity'
import {
  byId, label, readDirectory, record, records, roomAgent, text, urlId, workspaceLocation,
  type ChatRecord, type Directory, type WorkspaceProps,
} from './workspace-data'
import { AndroidChannelDetails } from './WorkspaceLists'
import { ChatButton, WorkspaceStatus, workspaceStyles } from './WorkspacePrimitives'
import { WorkspaceFrame, type Choice } from './WorkspaceFrame'
import { AndroidAccountSheet, AndroidCreationSheet } from './WorkspaceSheets'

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

function AndroidRoom(props: WorkspaceProps & RoomDirectory & { threadId?: string; rootId?: string; tab?: RoomTab }) {
  const { api, palette, action, directory, channel, threadId, rootId, tab } = props
  const visible = useChatForeground()
  const agent = roomAgent(directory, channel)
  const agentId = text(agent?.id)
  const channelId = byId(channel)
  const thread = threadId ?? text(channel.defaultThreadId)
  const conversation = agent && threadId && threadId !== channel.defaultThreadId ? threadId : ''
  const [starError, setStarError] = useState<unknown>()
  const t = (key: string) => chatText(palette, key)

  const published = () => roomSections(api.sections, props.address ?? api.path, Boolean(agent))
  const choices = published()
  const listsChats = Boolean(agent && threadId && !rootId)
  const tabs = roomTabs(choices.length ? choices : [
    { value: 'messages', title: t('Messages') }, { value: 'files', title: t('Files') },
  ], listsChats, t('Conversations'))
  const [selected, setSelected] = useState<RoomTab>(tab ?? 'messages')
  useLayoutEffect(() => { setSelected(tab ?? 'messages') }, [tab])
  const available = tabs.some(choice => choice.value === selected)
  const section = available ? selected : 'messages'
  const previous = useRef<RoomTab>('messages')
  useLayoutEffect(() => {
    // An initial deep link may precede the picker. Once admitted, loss of a choice retires it.
    if (!available && previous.current === selected) setSelected('messages')
    previous.current = section
  }, [available, section, selected])
  const select = (id: string) => {
    if (!visible) return
    Keyboard.dismiss()
    if (id === 'conversations' && listsChats) { setSelected('conversations'); return }
    if (!choices.length) {
      if (id === 'files' || id === 'messages') setSelected(id)
    } else chooseSection(published(), id, setSelected, action)
  }
  const home = Boolean(agent && (!threadId || section === 'conversations') && section !== 'files')
  const wantsMessages = Boolean(thread && section === 'messages' && !home)
  const activity = useConversationActivity(api, channelId, agentId, wantsMessages)
  const header = useConversationRecord(api, agentId, channelId, conversation, activity.active, activity.revision)
  // A readable id alone is not proof that this conversation belongs to the addressed DM.
  const verified = !conversation || Boolean(header.item)
  const transcript = verified && wantsMessages
  const move = useMoveUpdates(props, { channelId, threadId: conversation, agentId }, channel, header.item,
    activity.active && !rootId)
  const title = rootId ? t('Thread') : header.item ? conversationDisplayTitle(header.item, palette)
    : (agent ? label(agent) : label(channel)) || t('Messages')
  const openWeb = () => {
    const key = home ? homeDraftKey(channelId) : composerDraftKey(channelId, thread, rootId)
    const current = readComposerDraft(api, key)
    if (!current.text && !current.attachments.length) { action('present-web'); return }
    nessieConfirm({
      title: t('Open in web'), message: t('Your draft stays in the app.'), destructive: false,
      confirmTitle: t('Open in web'), cancelTitle: t('Cancel'), onConfirm: () => action('present-web'),
    })
  }
  const menu = workspaceMenu(props, props, threadId, setStarError, openWeb)
  const content = <>
    {starError != null && <NessieNotice tone="danger" message={t('Try again')}
      onDismiss={() => setStarError(undefined)} />}
    {!rootId && <NessieTabStrip tabs={tabs} value={section} onChange={select} />}
    {wantsMessages && !verified && header.item === undefined && <NessieSpinner />}
    {wantsMessages && !verified && header.item === null && <NessieErrorState layout="inline"
      message={t('Conversation unavailable')} onRetry={header.retry} />}
    {!rootId && move.notice}
    {agent && <View style={home ? workspaceStyles.fill : { display: 'none' }}>
      <AgentChatHome {...props} agentId={agentId} channelId={channelId} selected={threadId}
        active={activity.active && home} revision={activity.revision} writable={channel.viewerCanPost !== false}
        showMessages={() => setSelected('messages')} />
    </View>}
    {verified && (!agent || threadId) && thread ? <View style={transcript ? workspaceStyles.fill : { display: 'none' }}>
      <ChatForeground.Provider value={visible && transcript}>
        <AndroidConversation api={api} channel={channel} threadId={thread} rootId={rootId}
          palette={palette} action={action} agents={directory.agents} people={directory.people} roomTabs
          dmAgentId={agentId} revision={activity.revision} onActivity={agent ? activity.receive : undefined} />
      </ChatForeground.Provider>
    </View> : null}
    {section === 'files' && <AndroidChannelDetails {...props} kind="files" channel={channel} />}
    {!home && !thread && section === 'messages' &&
      <WorkspaceStatus palette={palette} empty={t('Conversation unavailable')} />}
  </>
  return <ConversationTheme palette={palette}>
    {agent ? <View style={workspaceStyles.fill} testID="nessie.native.chat">
      <NessieScreen scrolls={false} width="full" topBar={<NessieTopBar title={title}
        leading={{ kind: 'back', onPress: () => action('back') }}
        overflow={[
          menu.map(choice => ({ id: choice.id, title: choice.label, onPress: choice.run })),
          ...(!rootId && move.menu.length ? [move.menu] : []),
        ]} />}>
        {content}
      </NessieScreen>
    </View> : <WorkspaceFrame palette={palette} action={action} title={title} menu={menu}>
      {content}
    </WorkspaceFrame>}
  </ConversationTheme>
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
    key={JSON.stringify([api.owner, location.channelId, location.threadId, location.rootId])}
    threadId={location.threadId} rootId={location.rootId} tab={location.tab} />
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
  if (location.kind === 'creation') return <ConversationTheme palette={palette}>
    <AndroidCreationSheet key={owner} {...props} form={location.form} />
  </ConversationTheme>
  if (location.kind === 'web') return <ChatButton palette={palette}
    title={chatText(palette, 'Open in web')} onPress={() => action('present-web')} />
  if (location.kind === 'dev') {
    return <AndroidDevWorkspace key={owner} api={api} palette={palette} action={action} route={location.route} />
  }
  if (location.kind === 'inbox' && (location.route.kind === 'mail' || location.route.kind === 'compose')) {
    return <AndroidMailWorkspace key={owner} api={api} palette={palette} initialRoute={location.route}
      dockClearance={Math.max(0, Number(palette.clearance) || 0)}
      onBack={() => action('back')} onNavigate={to => action('navigate', to)} />
  }
  return <WorkspaceDirectory key={owner} {...props} />
}
