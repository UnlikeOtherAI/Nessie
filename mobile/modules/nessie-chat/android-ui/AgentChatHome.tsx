import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  NessieBottomBar, NessieComposer, NessieConversationRow, NessieEmptyState, NessieList, NessieLoadMore,
  NessieNotice, NessiePageMargin, NessieSearchField, NessieSectionHeader, type NessiePagingState,
} from '@nessie/mobile-ui'
import {
  conversationEndpoint, ConversationPages, conversationRow, ongoingShowMore, splitConversations,
} from './agent-conversations'
import { newMessageKey, readComposerDraft, useComposerDraft } from './ConversationDraft'
import { byId, record, roomThreadPath, urlId, type ChatRecord, type WorkspaceProps } from './workspace-data'
import { chatText } from './strings'
import { definitiveChatRefusal } from './chat-http-error'
import { getChatSession } from './session'
import { describeError } from './useTranscript'

type Entry = { key: string } & (
  | { kind: 'heading'; title: string }
  | { kind: 'row'; item: ChatRecord }
  | { kind: 'more'; state: NessiePagingState; title: string; onPress: () => void }
)

function usePages(api: WorkspaceProps['api'], agent: string, channel: string, search: string, ongoing: boolean,
  active: boolean, revision: number) {
  const pages = useMemo(() => new ConversationPages(path => api.page(path), agent, channel, search, ongoing),
    [api, agent, channel, search, ongoing])
  const page = useSyncExternalStore(pages.subscribe, pages.snapshot)
  useEffect(() => pages.suspend, [pages])
  useEffect(() => {
    if (!active) { pages.suspend(); return }
    const timer = setTimeout(() => { void pages.refresh() }, search ? 250 : 0)
    return () => clearTimeout(timer)
  }, [active, pages, revision, search])
  return { pages, page }
}

export const homeDraftKey = (channel: string) => 'agent-home/' + channel

export function AgentChatHome({ api, palette, action, agentId, channelId, selected, active, revision, showMessages,
  writable }: WorkspaceProps & {
  agentId: string; channelId: string; selected?: string; active: boolean; revision: number
  showMessages: () => void; writable: boolean
}) {
  const t = (key: string) => chatText(palette, key)
  const [query, setQuery] = useState('')
  const search = query.trim()
  const [expanded, setExpanded] = useState(false)
  const ongoing = usePages(api, agentId, channelId, search, true, active, revision)
  const chats = usePages(api, agentId, channelId, search, false, active, revision)
  const visible = splitConversations(ongoing.page, chats.page, selected, expanded)
  const draftKey = homeDraftKey(channelId)
  const [composer, update] = useComposerDraft(api, draftKey)
  const [sendError, setSendError] = useState('')
  const shown = useRef(false)
  useLayoutEffect(() => {
    shown.current = active
    return () => { shown.current = false }
  }, [active])
  const go = (id: string) => {
    if (id === selected) showMessages()
    else action('navigate', roomThreadPath(urlId(channelId), urlId(id)))
  }
  const send = async () => {
    const current = readComposerDraft(api, draftKey)
    if (!active || !writable || current.sending || !current.text.trim()) return
    const messageKey = current.messageKey || newMessageKey()
    if (!messageKey) { setSendError(t('Try again')); return }
    update({ ...current, sending: true, messageKey })
    setSendError('')
    try {
      const result = await api.request(conversationEndpoint(agentId), 'POST', {
        channelId, message: current.text, clientMessageId: messageKey,
      })
      const conversation = record(record(result).conversation)
      if (!byId(conversation) || conversation.agentId !== agentId || record(conversation.channel).id !== channelId) {
        throw new Error(t('Try again'))
      }
      update(draft => draft.messageKey === messageKey ? { ...draft, text: '', messageKey: '' } : draft)
      if (shown.current && getChatSession(api.owner) === api) go(byId(conversation))
    } catch (error) {
      if (definitiveChatRefusal(error)) {
        update(draft => draft.messageKey === messageKey ? { ...draft, messageKey: '' } : draft)
      }
      setSendError(describeError(error, t('Try again')))
    } finally {
      update(draft => ({ ...draft, sending: false }))
    }
  }

  const entries: Entry[] = []
  const append = (section: typeof ongoing, rows: ChatRecord[], routine: boolean, more: boolean) => {
    const { page, pages } = section
    const title = routine ? 'Ongoing' : 'Chats'
    if (routine ? rows.length : visible.showChats) entries.push({ kind: 'heading', key: title, title: t(title) })
    for (const item of rows) entries.push({ kind: 'row', key: byId(item), item })
    const onPress = () => {
      if (page.failed) { void pages.retry(); return }
      if (!routine) { void pages.more(); return }
      const step = ongoingShowMore(page.rows.length, rows.length, expanded, page.cursor)
      setExpanded(step.expanded)
      if (step.fetchNextPage) void pages.more()
    }
    const state: NessiePagingState = page.failed
      ? { status: 'failed', message: t('Couldn’t load these conversations.') }
      : page.loading || !page.depth ? { status: 'loading' } : { status: more ? 'more' : 'finished' }
    if (state.status !== 'finished') entries.push({
      kind: 'more', key: title + '/page', state, title: t(routine ? 'Show more' : 'Load more'), onPress,
    })
  }
  append(ongoing, visible.ongoing, true, visible.hasMore)
  append(chats, visible.chats, false, Boolean(chats.page.cursor))

  return <>
    <NessieList data={entries} keyExtractor={item => item.key}
      header={<NessiePageMargin>
        <NessieSearchField value={query} placeholder={t('Search conversations')}
          onChangeText={value => { setQuery(value.slice(0, 200)); setExpanded(false) }} />
      </NessiePageMargin>}
      onRefresh={async () => { await Promise.all([ongoing.pages.refresh(), chats.pages.refresh()]) }}
      empty={visible.empty
        ? <NessieEmptyState title={t(search ? 'No conversations match your search' : 'No conversations yet')} />
        : undefined}
      renderItem={entry => {
        if (entry.kind === 'heading') return <NessieSectionHeader title={entry.title} />
        if (entry.kind === 'more') return <NessieLoadMore title={entry.title}
          state={entry.state} onPress={entry.onPress} />
        const id = byId(entry.item)
        return <NessieConversationRow {...conversationRow(entry.item, palette)}
          isSelected={selected === id} onPress={() => go(id)} />
      }} />
    {writable && <NessieBottomBar>
      <NessieComposer placeholder={t('Start a conversation')} isBusy={composer.sending} value={composer.text}
        accessory={sendError ? <NessieNotice tone="danger" message={sendError} onDismiss={() => setSendError('')} />
          : undefined}
        onChangeText={text => update(draft => draft.sending ? draft : { ...draft, text })}
        onSend={() => { void send() }} />
    </NessieBottomBar>}
  </>
}
