import type { IconName } from '@nessie/mobile-ui'
import { ConversationSummaryBindings, type ConversationSummaryModel } from '../catalogue.generated'
import { number, recentTime, record, records, string, type ChatRecord } from './conversation-model'
import { definitiveChatRefusal } from './chat-http-error'
import { chatText } from './strings'

type Palette = Record<string, string>
const sources = new Map<string, [IconName, string]>([
  ['schedule', ['calendarClock', 'Scheduled updates']],
  ['event', ['zap', 'Event updates']],
  ['project', ['checklist', 'Project work']],
  ['workflow', ['automations', 'Workflow updates']],
  ['crm_watches', ['eye', 'Watched records']],
  ['newsletter_subscribers', ['newsletter', 'Newsletter subscribers']],
  ['manual', ['play', 'Manual trigger']],
])

export function sourceLabel(palette: Palette, kind: string, fallback: string) {
  const source = sources.get(kind)
  return source ? chatText(palette, source[1]) : fallback
}

export function conversationDisplayTitle(item: ChatRecord, palette: Palette) {
  const kind = string(record(item.source).kind)
  const title = string(item.title)
  if (item.titleFrom === 'sourceLabel' && kind) return sourceLabel(palette, kind, title)
  return item.titleIsDefault ? chatText(palette, 'New conversation') : title
}

export function conversationRow(item: ChatRecord, palette: Palette) {
  const run = record(item.activeRun)
  const model: ConversationSummaryModel = {
    title: conversationDisplayTitle(item, palette),
    preview: string(run.progressLine) || string(item.lastMessagePreview) || chatText(palette, 'No messages yet'),
    unreadCount: number(item.unreadCount),
  }
  const kind = string(record(item.source).kind)
  const mark = sources.get(kind)
  const unreadCount = model[ConversationSummaryBindings.unreadBadge]
  return {
    title: model[ConversationSummaryBindings.rowTitle],
    preview: model[ConversationSummaryBindings.rowPreview],
    time: recentTime(item.lastActivityAt, palette.language),
    unreadCount,
    unreadLabel: unreadCount > 0 ? chatText(palette, '%lld unread', unreadCount) : undefined,
    runningLabel: item.activeRun ? chatText(palette, 'Running') : undefined,
    failedLabel: !item.activeRun && item.lastRunOutcome === 'failed' ? chatText(palette, 'Failed') : undefined,
    sourceIcon: mark?.[0],
    sourceLabel: mark ? chatText(palette, mark[1]) : undefined,
  }
}

export function conversationMatches(item: ChatRecord, agentId: string, channelId: string, threadId: string) {
  return item.id === threadId && item.agentId === agentId && record(item.channel).id === channelId
}

export const conversationEndpoint = (agent: string) => '/api/v1/agents/' + encodeURIComponent(agent) + '/conversations'

export function conversationListPath(agent: string, channel: string, search: string, ongoing: boolean) {
  const query = '?channelId=' + encodeURIComponent(channel) + (ongoing ? '&bound=only&limit=15' : '&bound=exclude')
  return conversationEndpoint(agent) + query + (search.trim() ? '&q=' + encodeURIComponent(search.trim()) : '')
}

export function ongoingWindow(rows: ChatRecord[], selected: string | undefined, expanded: boolean, cursor: string) {
  const end = expanded ? rows.length : Math.max(5, rows.findIndex(row => row.id === selected) + 1)
  return { rows: rows.slice(0, end), hasMore: rows.length > end || Boolean(cursor) }
}

export function ongoingShowMore(loaded: number, shown: number, expanded: boolean, cursor: string) {
  return { expanded: true, fetchNextPage: Boolean(cursor) && (expanded || loaded <= shown) }
}

type PageSet = {
  rows: ChatRecord[]; cursor: string; depth: number; loading?: 'more' | 'refresh'; failed?: 'more' | 'refresh'
}

/** Each section owns its cursor chain. A refresh replays the loaded depth with new cursors and
 * replaces it atomically, leaving the previous pages readable if even the last read fails. */
export class ConversationPages {
  private current: PageSet = { rows: [], cursor: '', depth: 0 }
  private request = 0
  private listeners = new Set<() => void>()
  private readonly path: string

  constructor(private read: (path: string) => Promise<unknown>, private agent: string,
    private channel: string, search: string, private ongoing: boolean) {
    this.path = conversationListPath(agent, channel, search, ongoing)
  }

  snapshot = () => this.current
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }

  private publish(next: PageSet) {
    this.current = next
    this.listeners.forEach(notify => notify())
  }

  suspend = () => {
    this.request++
    if (this.current.loading) this.publish({ ...this.current, loading: undefined })
  }

  refresh = () => this.load('refresh')
  more = () => this.load('more')
  retry = () => this.load(this.current.failed ?? 'refresh')

  private async load(mode: 'more' | 'refresh') {
    const before = this.current
    const more = mode === 'more'
    if (more && (!before.cursor || before.loading)) return
    const id = ++this.request
    const target = Math.max(1, before.depth + (more || before.loading === 'more' ? 1 : 0))
    const rows = new Map<string, ChatRecord>()
    if (more) for (const item of before.rows) rows.set(string(item.id), item)
    let cursor = more ? before.cursor : ''
    let depth = more ? before.depth : 0
    this.publish({ ...before, loading: mode, failed: undefined })
    try {
      do {
        const page = record(await this.read(this.path + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')))
        if (id !== this.request) return
        if (!Array.isArray(page.data)) throw new Error('Invalid conversation page')
        const items = records(page.data).filter(item => {
          // Older servers ignore bound. Never walk their ordinary chat pages as Ongoing.
          if (this.ongoing && !string(record(item.source).kind)) return false
          return string(item.id) && (!item.agentId || item.agentId === this.agent)
            && (!record(item.channel).id || record(item.channel).id === this.channel)
        })
        for (const item of items) rows.set(string(item.id), item)
        const meta = record(page.meta)
        const next = meta.hasMore === true ? string(meta.nextCursor) : ''
        cursor = next === cursor || (this.ongoing && !items.length) ? '' : next
        depth++
      } while (cursor && depth < target)
      this.publish({ rows: [...rows.values()], cursor, depth })
    } catch (error) {
      if (id !== this.request) return
      this.publish(definitiveChatRefusal(error)
        ? { rows: [], depth: 0, cursor: '', failed: 'refresh' }
        : { ...before, loading: undefined, failed: mode })
    }
  }
}

export function splitConversations(ongoing: PageSet, chats: PageSet, selected: string | undefined, expanded: boolean) {
  const ids = new Set(ongoing.rows.map(item => item.id))
  const ordinary = chats.rows.filter(item => !ids.has(item.id))
  const shown = ongoingWindow(ongoing.rows, selected, expanded, ongoing.cursor)
  const settled = [ongoing, chats].every(page => page.depth > 0 && !page.loading && !page.failed)
  return {
    ongoing: shown.rows, chats: ordinary, hasMore: shown.hasMore,
    showChats: shown.rows.length > 0 && ordinary.length > 0,
    empty: settled && !shown.rows.length && !ordinary.length && !chats.cursor,
  }
}
