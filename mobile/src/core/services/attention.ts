import type { CoreService, CoreServiceContext, MeResponse } from '../contract'
import { countUnreadChannelMessages } from '../../../../admin/src/facades/channels/unread-count'
import { familyViewer, presentationOf } from '../../../../admin/src/navigation/family-sections'
import type { AppCore } from '../navigation/app-core'
import { countOf, fieldsOf, readData, rowsOf, textOf, type Fields } from '../navigation/read'
import { topOf } from '../navigation/reducer'
import { interfaceOfMe } from '../session/teams'
import { startPulse, type Front, type Report } from './pulse'

export type AttentionCore = Pick<AppCore, 'chrome' | 'navigation' | 'store'>

type Parts = {
  front: Front
  /** The number on the app's icon. */
  icon(total: number): void
  report: Report
}

const CHANNELS = '/api/v1/messaging/channels'
const SUMMARY = '/api/v1/messaging/alerts/summary'
export const ATTENTION_MS = 15_000

/** What waits on a family's own two tabs: unread alerts on Home, unread messages on Chat. */
type FamilyCounts = { home: number; chat: number }

type Counts = { channels: number; projects: number; knowledge: number; family?: FamilyCounts }
const NOTHING: Counts = { channels: 0, projects: 0, knowledge: 0 }

/**
 * A family's chat: a room or conversation the person is in that belongs to no
 * other surface, the rule the family's own chat list keeps (`isChat` in
 * `admin/src/family/chat/chat-list.ts`).
 */
const isFamilyChat = (channel: Fields): boolean => !channel.archivedAt && !channel.dashboardId
  && channel.scope !== 'clients'
  && (!channel.systemChannelType || channel.systemChannelType === 'personal_assistant')
  && (channel.type === 'dm' || channel.viewerIsMember === true)

/**
 * What waits on a family's Home and Chat tabs, as `useFamilyNavigation`
 * counts them on the web: the unread alerts on Home, where For you lists them
 * (a young child's Home has no For you, so nothing to count), and the unread
 * messages of the family's chats.
 */
const familyCounts = (me: MeResponse, channels: readonly Fields[], alerts: number): FamilyCounts => ({
  chat: channels.filter(isFamilyChat).reduce((sum, channel) => sum + countOf(channel.unreadCount), 0),
  home: presentationOf(familyViewer(me)) === 'young' ? 0 : alerts,
})

/**
 * The numbers on the tabs and on the app's icon. The server owns them: what
 * the channels have unread, and the assigned work, the documents and the
 * alerts of its summary. Focus mode shows none of those, here as on the web. A
 * family's Home and Chat carry their own, which its web frame draws whatever
 * focus mode says.
 */
export class AttentionWatch {
  private core: AttentionCore | null = null
  /** The conversation behind each channel's own address. */
  private feeds = new Map<string, string>()
  private readonly listeners = new Set<() => void>()

  constructor(private readonly parts: Parts) {}

  attach(core: AttentionCore): void {
    this.core = core
    // A session that had ended before this run leaves its number on the icon.
    core.store.subscribe(({ next: { phase } }) => {
      if (phase === 'signed-out' || phase === 'refused' || phase === 'reauthorise') this.parts.icon(0)
    })
  }

  /** The thread a channel opens with, or null while its channels have not been read. */
  readonly feedOf = (channelId: string): string | null => this.feeds.get(channelId) ?? null

  /** Hears when channels were read for the first time, or there are other ones. */
  readonly onFeeds = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  readonly service: CoreService = { name: 'attention', start: context => {
    if (!this.core) throw new Error('The badges start before the core that shows them.')
    return this.watch(this.core, context)
  } }

  private watch(core: AttentionCore, context: CoreServiceContext): () => void {
    const { front, icon, report } = this.parts
    /** Null until they are read. What the last run left is better than a zero that is not true. */
    let counts: Counts | null = null
    let drawn = ''
    const draw = (): void => {
      if (!counts) return
      const focus = context.session().me.user.preferences?.focusModeEnabled === true
      const work = focus ? NOTHING : counts
      // Every time: a push that arrived meanwhile wrote its own number there.
      icon(work.channels + work.projects + work.knowledge)
      const badges: Record<string, number> = {
        channels: work.channels, projects: work.projects, knowledge: work.knowledge,
      }
      if (counts.family) {
        badges['family-home'] = counts.family.home
        badges['family-chat'] = counts.family.chat
      }
      const next = JSON.stringify(badges)
      if (next === drawn) return
      drawn = next
      core.chrome.dispatch({ type: 'nessie:attention', badges })
    }
    const pulse = startPulse({
      context, front, report, every: ATTENTION_MS,
      run: async wanted => {
        const [channels, summary] = await Promise.all([
          readData(context.request, CHANNELS).then(rowsOf), readData(context.request, SUMMARY).then(fieldsOf),
        ])
        if (!wanted()) return
        this.learnFeeds(channels)
        const me = context.session().me
        const alerts = countOf(summary.unreadCount)
        const unread = channels.map(channel => ({ unreadCount: countOf(channel.unreadCount) }))
        counts = {
          channels: countUnreadChannelMessages(unread),
          projects: countOf(fieldsOf(summary.assignedWork).total),
          knowledge: countOf(fieldsOf(summary.knowledge).total),
          ...(interfaceOfMe(me) === 'family' ? { family: familyCounts(me, channels, alerts) } : {}),
        }
        core.chrome.tell({ unreadAlerts: alerts })
        draw()
      },
    })
    let at = topOf(core.navigation.getView().state)?.key
    const stops = [
      pulse.stop,
      core.store.subscribe(({ next }) => { if (next.phase === 'signed-in') draw() }),
      // Opening a conversation reads it, and leaving one may leave it read.
      core.navigation.subscribe(() => {
        const next = topOf(core.navigation.getView().state)?.key
        if (next === at) return
        at = next
        pulse.again()
      }),
    ]
    return () => {
      for (const stop of stops) stop()
      this.feeds = new Map()
      icon(0)
    }
  }

  private learnFeeds(channels: ReturnType<typeof rowsOf>): void {
    const feeds = new Map(channels.flatMap(channel => {
      const thread = textOf(channel.defaultThreadId)
      return thread ? [[textOf(channel.id), thread] as const] : []
    }))
    const same = feeds.size === this.feeds.size && [...feeds].every(([id, thread]) => this.feeds.get(id) === thread)
    this.feeds = feeds
    if (!same) for (const listener of [...this.listeners]) listener()
  }
}
