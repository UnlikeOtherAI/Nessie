import { chatMentionIds, createChatMentionMatcher } from '@nessie/schemas/chat-mentions'
import { NessieNotice, NessiePageMargin, NessieSheet } from '@nessie/mobile-ui'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native'
import { ConversationStack } from '../catalogue.generated'
import { AndroidChatCards } from './AndroidChatCards'
import { messageCardTarget } from './card-model'
import { ChatIdentityTile, personLabel } from './ChatAvatar'
import { ChatComposer } from './ChatComposer'
import { chatMedia, composerDraftKey } from './ConversationDraft'
import { ChatButton, ChatEmojiPicker, ChatSheet, ChatTextInput, type ConversationPalette, InlineChatMarkdown,
  MessageAttachments } from './ConversationMedia'
import { ConversationTheme } from './ConversationTheme'
import { ThreadAccess, TicketWorkComposer } from './TicketWorkComposer'
import { ThoughtLog } from './ThoughtLog'
import type { ConversationActivity } from './conversation-activity'
import { canComposeMessage, type ChatRecord, label, messageCommands, messageRoot, number, record, records,
  roomThreadPath, string } from './conversation-model'
import { useChatForeground } from './foreground'
import type { ChatSession } from './session'
import { chatText } from './strings'
import { describeError, type ThoughtEntry, useTranscript } from './useTranscript'

type Props = {
  api: ChatSession; channel: ChatRecord; threadId: string; rootId?: string;
  palette: ConversationPalette; action: (id: string, value?: string) => void;
  agents: readonly ChatRecord[]; people: readonly ChatRecord[]; inline?: boolean; roomTabs?: boolean
  dmAgentId?: string; revision?: number; onActivity?: ConversationActivity
}

type MessagePanel = { kind: 'actions' | 'reaction' | 'edit' | 'delete'; id: string }
  | { kind: 'thought'; id: string; seedThoughts?: readonly ThoughtEntry[] }
const workEventLabels: Readonly<Record<string, string>> = {
  woken: 'Work resumed', stopped: 'Work stopped', document_woken: 'Work resumed by a document change',
  reminder_cancelled: 'Reminder cancelled',
}

export function AndroidConversation(props: Props) {
  const { api, channel, threadId, rootId } = props
  const focused = useChatForeground()
  return <ConversationTheme palette={props.palette}>
    <ThreadAccess key={JSON.stringify([api.owner, channel.id, threadId, rootId])} api={api}
      palette={props.palette} focused={focused} channelId={string(channel.id)}
      threadId={threadId === channel.defaultThreadId ? '' : threadId}>
      {work => <Transcript {...props} work={work} />}
    </ThreadAccess>
  </ConversationTheme>
}

function Transcript({ api, channel, threadId, rootId, palette, action, agents, people, inline, roomTabs,
  dmAgentId, revision, onActivity, work }: Props & { work: ChatRecord | null }) {
  const focused = useChatForeground()
  const [shownPanel, setPanel] = useState<MessagePanel | null>(null)
  const panel = focused ? shownPanel : null
  const [edit, setEdit] = useState('')
  const [panelError, setPanelError] = useState('')
  const [panelBusy, setPanelBusy] = useState(false)
  const activeMutation = useRef(false)
  const openingMention = useRef(false)
  const markingUnread = useRef(new Set<string>())
  const scroll = useRef<ScrollView>(null)
  const followLatest = useRef(!rootId)
  const channelId = string(channel.id)
  const fallback = chatText(palette, 'Try again')
  const {
    rows, parent, cursor, loaded, runs, error, setError, refresh, loadEarlier, loadingEarlier, replaceMessage,
  } = useTranscript(api, channelId, threadId, rootId, focused, !inline, channel.viewerIsMember !== false,
    fallback, onActivity)
  useEffect(() => { if (!focused) setPanel(null) }, [focused])
  const path = `/api/v1/messaging/threads/${threadId}`
  const draftKey = composerDraftKey(channelId, threadId, rootId)
  const displayed = rows.filter(row => row.id !== parent?.id)
  if (parent) displayed.unshift(parent)
  const message = panel && panel.kind !== 'thought' ? displayed.find(row => row.id === panel.id) : undefined
  const commands = message ? messageCommands(message, channel, api.userId, rootId, dmAgentId) : undefined
  const navigate = (destination: string) => action('navigate', destination)
  const matchMention = useMemo(() => createChatMentionMatcher([
    ...people.filter(person => !person.deactivatedAt).map(person =>
      ({ id: string(person.id), kind: 'user' as const, name: string(person.displayName) })),
    ...agents.map(agent => ({ id: string(agent.id), kind: 'agent' as const, name: string(agent.name) })),
  ]), [people, agents])

  const openMention = async (userId: string) => {
    if (openingMention.current) return
    openingMention.current = true
    try {
      navigate(await api.directMessagePath(userId))
    } catch (cause) {
      setError(describeError(cause, fallback))
    } finally {
      openingMention.current = false
    }
  }
  const reply = (row: ChatRecord) => navigate(roomThreadPath(channelId, threadId, messageRoot(row)))
  const dateText = (value: unknown, time: boolean) => {
    const date = new Date(string(value))
    if (!Number.isFinite(date.getTime())) return ''
    const locale = palette.language || undefined
    const format: Intl.DateTimeFormatOptions = time ? { hour: 'numeric', minute: '2-digit' } : { month: 'long', day: 'numeric' }
    try { return new Intl.DateTimeFormat(locale, format).format(date) }
    catch { return new Intl.DateTimeFormat(undefined, format).format(date) }
  }

  const messageMutation = async (operation: () => Promise<unknown>, dismiss = false) => {
    if (activeMutation.current) return
    activeMutation.current = true
    setPanelError('')
    setPanelBusy(true)
    try {
      const result = await operation()
      if (dismiss) { replaceMessage(result); setPanel(null) }
      await refresh().catch(cause => setError(describeError(cause, fallback)))
    } catch (cause) {
      const problem = describeError(cause, fallback)
      if (dismiss) setPanelError(problem)
      else setError(problem)
    } finally {
      activeMutation.current = false
      setPanelBusy(false)
    }
  }

  const react = (messageId: string, emoji: string) => {
    void messageMutation(() => api.request(`${path}/messages/${messageId}/reactions`, 'POST', { emoji }))
  }

  const markUnread = async (row: ChatRecord) => {
    const id = string(row.id)
    if (markingUnread.current.has(id)) return
    markingUnread.current.add(id)
    try { await api.request(`${path}/read`, 'POST', { rootMessageId: messageRoot(row), lastReadMessageId: id, unread: true }) }
    catch (cause) { setError(describeError(cause, fallback)) }
    finally { markingUnread.current.delete(id) }
  }

  const copy = (text: string) => {
    setPanel(null)
    void chatMedia?.copy(text).catch(cause => setError(describeError(cause, fallback)))
  }

  const showActions = (id: string) => {
    Keyboard.dismiss()
    setPanelError('')
    setPanel({ kind: 'actions', id })
  }

  const renderRow = (row: ChatRecord) => {
    const id = string(row.id)
    const access = messageCommands(row, channel, api.userId, rootId, dmAgentId)
    if (row.role === 'system') {
      if (row.restricted === true || row.deletedAt != null) return null
      const work = record(record(row.metadata).ticketWorkEvent)
      const event = workEventLabels[string(work.kind)]
      return event && work.summary ? <View style={styles.workEvent}>
        <Text style={[styles.author, { color: palette.textMuted }]}>{chatText(palette, event)}</Text>
        <Text style={{ color: palette.textMuted }}>{string(work.summary)}</Text>
      </View> : null
    }
    const agent = agents.find(candidate => candidate.id === row.agentId)
    const rowAuthor = record(row.author)
    const authorId = string(rowAuthor.id) || string(row.authorId) || string(row.userId)
    const person = !agent && !row.agentId
      ? people.find(candidate => candidate.id === authorId) ?? (authorId ? rowAuthor : undefined)
      : undefined
    const author = label(rowAuthor) || (agent && label(agent))
      || (person && personLabel(person))
      || chatText(palette, row.role === 'assistant' ? 'Assistant' : 'Member')
    const reactions = new Map<string, number>()
    for (const reaction of records(row.reactions)) {
      const emoji = string(reaction.emoji)
      if (emoji) reactions.set(emoji, (reactions.get(emoji) ?? 0) + 1)
    }
    const replyCount = number(row.replyCount)
    const target = messageCardTarget(channel.id, row)
    const mentionIds = chatMentionIds(row)
    return <View style={styles.message}>
      {agent || row.agentId ? (
        <ChatIdentityTile api={api} palette={palette} kind="agent"
          agent={agent ?? { ...rowAuthor, id: string(row.agentId) || authorId, name: author }}
          viewerId={api.userId} label={author} size={34} />
      ) : (
        <ChatIdentityTile api={api} palette={palette} kind="person"
          person={person ? { ...rowAuthor, ...person } : rowAuthor}
          idOverride={authorId} label={author} size={34} />
      )}
      <View style={styles.content}>
        <View style={styles.messageHeader}>
          <Text style={[styles.author, { color: palette.text }]}>{author}</Text>
          <Text style={[styles.time, { color: palette.textMuted }]}>{dateText(row.createdAt, true)}</Text>
          {access.readable && row.editedAt != null ?
            <Text style={[styles.time, { color: palette.textMuted }]}>{chatText(palette, '(edited)')}</Text> : null}
        </View>
        {row.restricted === true ?
          <Text style={{ color: palette.textMuted }}>{chatText(palette, 'Restricted message')}</Text>
          : row.deletedAt != null ? <Text style={{ color: palette.textMuted }}>{chatText(palette, 'Message deleted')}</Text>
            : <>
              {row.content ? <InlineChatMarkdown text={string(row.content)} palette={palette}
                scanMention={(text, at) => {
                  const mention = matchMention(text, at, mentionIds)
                  return mention && { label: mention.label,
                    userId: mention.target?.kind === 'user' ? mention.target.id : undefined }
                }}
                onMention={userId => { void openMention(userId) }} /> : null}
              <AndroidChatCards session={api} channel={channel} message={row} palette={palette} navigate={navigate}
                dmAgentId={dmAgentId} revision={revision}
                presentMessage={descriptor => action('present-message', descriptor)}
                renderMarkdown={text => <InlineChatMarkdown text={text} palette={palette} />} />
              {row.attachmentCount !== 0 ? <MessageAttachments api={api} messageId={id} palette={palette}
                onOpenInWeb={target ? () => action('present-message', target) : undefined} /> : null}
            </>}
        {access.react && reactions.size ? <View style={styles.reactions}>
          {[...reactions].map(([emoji, count]) => <ChatButton key={emoji} palette={palette} label={`${emoji} ${count}`}
            accessibilityLabel={`${chatText(palette, 'Reaction')} ${emoji} ${count}`} disabled={panelBusy} tone="chip"
            onPress={() => react(id, emoji)} />)}
        </View> : null}
        {!rootId && access.readable && !row.requiresConfirmation && replyCount > 0 ?
          <ChatButton palette={palette} label={chatText(palette, replyCount === 1 ? '%lld reply' : '%lld replies', replyCount)}
            onPress={() => reply(row)} /> : null}
      </View>
      {access.readable ? <ChatButton palette={palette} icon="more-horiz" label={chatText(palette, 'Message actions')}
        onPress={() => showActions(id)} /> : null}
    </View>
  }

  const transcript = <>
    {error ? <View style={styles.status}>
      <Text accessibilityRole="alert" style={{ color: palette.danger, flex: 1 }}>{error}</Text>
      <ChatButton palette={palette} label={chatText(palette, loaded ? 'Dismiss' : 'Try again')}
        onPress={() => {
          setError('')
          if (!loaded) void refresh().catch(cause => setError(describeError(cause, fallback)))
        }} />
    </View> : null}
    {!loaded && !error ? <ActivityIndicator style={styles.loading} color={palette.link} /> : null}
    {cursor ? <ChatButton palette={palette} label={chatText(palette, 'Earlier messages')}
      disabled={loadingEarlier} onPress={() => { followLatest.current = false; void loadEarlier() }} /> : null}
    {displayed.map((row, index) => {
      const day = string(row.createdAt).slice(0, 10)
      return <View key={string(row.id)}>
        {day !== string(displayed[index - 1]?.createdAt).slice(0, 10) ? <Text accessibilityRole="header"
          style={[styles.day, { color: palette.textMuted }]}>{dateText(row.createdAt, false)}</Text> : null}
        {renderRow(row)}
      </View>
    })}
    {runs.filter(run => run.id && run.root === (rootId ?? '')).map(run => {
      const runAgent = run.agentId ? agents.find(candidate => candidate.id === run.agentId)
        ?? { id: run.agentId } : undefined
      return <View key={run.id} style={styles.run}>
        <View style={styles.status}>
          {runAgent ? <ChatIdentityTile api={api} palette={palette} kind="agent" agent={runAgent}
            viewerId={api.userId} size={22} /> : null}
          <ActivityIndicator color={palette.link} />
          <ChatButton palette={palette} label={chatText(palette, 'Thinking…')}
            onPress={() => setPanel({
              kind: 'thought', id: run.id, seedThoughts: run.thoughts,
            })} />
          <ChatButton palette={palette} label={chatText(palette, 'Stop')} disabled={panelBusy} tone="danger" onPress={() => {
            void messageMutation(() => api.request(`/api/v1/agents/runs/${encodeURIComponent(run.id)}/cancel`, 'POST', {}))
          }} />
        </View>
        {run.text ? <InlineChatMarkdown text={run.text} palette={palette} /> : null}
      </View>
    })}
  </>

  const slots = {
    tabs: rootId || roomTabs ? null : <View style={[styles.sections, { borderBottomColor: palette.divider }]}>
      <ChatButton palette={palette} label={chatText(palette, 'Files')}
        onPress={() => navigate(`/channels/${channelId}?tab=files`)} />
    </View>,
    transcript: inline ? transcript : <ScrollView ref={scroll} style={styles.fill} keyboardShouldPersistTaps="handled"
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      onScroll={event => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent
        if (!rootId) followLatest.current = contentSize.height - layoutMeasurement.height - contentOffset.y < 100
      }} scrollEventThrottle={64}
      onContentSizeChange={() => { if (followLatest.current) scroll.current?.scrollToEnd({ animated: false }) }}>
      {transcript}
    </ScrollView>,
    composer: canComposeMessage(channel, rootId, parent) ?
      <TicketWorkComposer work={work} palette={palette} navigate={navigate}>
        <ChatComposer api={api} draftKey={draftKey} channel={channel} threadId={threadId} rootId={rootId}
          agents={agents} people={people} palette={palette} refresh={refresh} focused={focused} report={setError} />
      </TicketWorkComposer> : null,
  }
  const messageLink = message && commands?.readable ? api.messageLink(channelId, message) : null
  const confirmDelete = () => {
    if (panel?.kind !== 'delete' || !commands?.delete) return
    void messageMutation(() => api.request(`${path}/messages/${panel.id}`, 'DELETE'), true)
  }
  return <View style={[inline ? undefined : styles.fill, { backgroundColor: palette.surface }]}>
    {ConversationStack.map(slot => <Fragment key={slot}>{slots[slot]}</Fragment>)}
    {panel?.kind === 'actions' && message && commands?.readable ? <ChatSheet palette={palette}
      title={chatText(palette, 'Message actions')} close={() => setPanel(null)}>
      <ScrollView style={styles.actions}>
        {commands.reply ? <ChatButton palette={palette} label={chatText(palette, 'Reply in thread')}
          onPress={() => { setPanel(null); reply(message) }} /> : null}
        {commands.react ? <ChatButton palette={palette} label={chatText(palette, 'Add reaction')}
          onPress={() => setPanel({ kind: 'reaction', id: panel.id })} /> : null}
        {chatMedia && commands.copyText ? <ChatButton palette={palette} label={chatText(palette, 'Copy text')}
          onPress={() => copy(string(message.content))} /> : null}
        {chatMedia && messageLink ? <ChatButton palette={palette} label={chatText(palette, 'Copy link to message')}
          onPress={() => copy(messageLink)} /> : null}
        {commands.markUnread ? <ChatButton palette={palette} label={chatText(palette, 'Mark as unread')}
          onPress={() => { setPanel(null); void markUnread(message) }} /> : null}
        {commands.thought ? <ChatButton palette={palette} label={chatText(palette, 'Thought process')}
          onPress={() => setPanel({
            kind: 'thought', id: commands.thought,
            seedThoughts: runs.find(r => r.id === commands.thought)?.thoughts,
          })} /> : null}
        {commands.edit ? <ChatButton palette={palette} label={chatText(palette, 'Edit message')}
          onPress={() => { setEdit(string(message.content)); setPanel({ kind: 'edit', id: panel.id }) }} /> : null}
        {commands.delete ? <ChatButton palette={palette} label={chatText(palette, 'Delete message')} tone="danger"
          onPress={() => setPanel({ kind: 'delete', id: panel.id })} /> : null}
      </ScrollView>
    </ChatSheet> : null}
    {panel?.kind === 'reaction' && commands?.react ? <ChatEmojiPicker palette={palette} close={() => setPanel(null)}
      choose={emoji => { setPanel(null); react(panel.id, emoji) }} /> : null}
    {panel?.kind === 'thought' ? <ThoughtLog api={api} palette={palette} threadId={threadId} runId={panel.id}
      key={panel.id} seedEntries={runs.find(r => r.id === panel.id)?.thoughts ?? panel.seedThoughts}
      close={() => setPanel(null)} /> : null}
    {panel?.kind === 'edit' && commands?.edit ? <ChatSheet palette={palette} title={chatText(palette, 'Edit message')}
      close={() => setPanel(null)} closeLabel={chatText(palette, 'Cancel')} busy={panelBusy}>
      <ChatTextInput multiline palette={palette} style={[styles.editor, { backgroundColor: palette.controlSurface }]}
        value={edit} onChangeText={setEdit}
        editable={!panelBusy} accessibilityLabel={chatText(palette, 'Edit message')} />
      {panelError ? <Text accessibilityRole="alert" style={{ color: palette.danger }}>{panelError}</Text> : null}
      <ChatButton palette={palette} label={chatText(palette, 'Save')} disabled={panelBusy || !edit.trim()}
        tone="primary" onPress={() => {
        void messageMutation(() => api.request(`${path}/messages/${panel.id}`, 'PATCH', { content: edit }), true)
      }} />
    </ChatSheet> : null}
    {panel?.kind === 'delete' && commands?.ticketWorkCard ? <NessieSheet isPresented
      title={chatText(palette, 'Delete message?')} onClose={() => setPanel(null)}
      confirm={{ title: chatText(palette, 'Delete'), isLoading: panelBusy, onPress: confirmDelete }}>
      <NessiePageMargin>
        <NessieNotice tone="warning" message={chatText(palette,
          'Deleting this card stops news about this ticket in your chat with this agent; the agent keeps working on it. This cannot be undone.')} />
        {panelError ? <NessieNotice tone="danger" message={panelError} /> : null}
      </NessiePageMargin>
    </NessieSheet> : panel?.kind === 'delete' && commands?.delete ? <ChatSheet palette={palette}
      title={chatText(palette, 'Delete message?')}
      close={() => setPanel(null)} closeLabel={chatText(palette, 'Cancel')} busy={panelBusy}>
      {panelError ? <Text accessibilityRole="alert" style={{ color: palette.danger }}>{panelError}</Text> : null}
      <ChatButton palette={palette} label={chatText(palette, 'Delete message')} tone="danger"
        disabled={panelBusy} onPress={confirmDelete} />
    </ChatSheet> : null}
  </View>
}

const styles = StyleSheet.create({
  fill: { flex: 1 }, sections: { borderBottomWidth: StyleSheet.hairlineWidth, alignItems: 'flex-start' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12 }, loading: { minHeight: 44 },
  day: { fontSize: 13, fontWeight: '700', textAlign: 'center', marginVertical: 8 },
  message: { paddingVertical: 6, paddingLeft: 14, flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  content: { flex: 1, gap: 4 }, messageHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 7, flexWrap: 'wrap' },
  author: { fontSize: 14, fontWeight: '700' }, time: { fontSize: 12 },
  workEvent: { paddingHorizontal: 18, paddingVertical: 4 }, reactions: { flexDirection: 'row', flexWrap: 'wrap' },
  run: { paddingHorizontal: 8, paddingVertical: 6 }, actions: { flexShrink: 1 },
  editor: { minHeight: 100, maxHeight: 220, fontSize: 16, textAlignVertical: 'top', padding: 8, borderRadius: 8 },
})
