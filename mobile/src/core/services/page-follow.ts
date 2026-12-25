import { isAppPagePath } from '@nessie/schemas/app-pages'
import type { CoreService, CoreServiceContext } from '../contract'
import { pathnameOf } from '../navigation/address'
import type { AppCore } from '../navigation/app-core'
import { textOf } from '../navigation/read'
import { activeVisit } from '../navigation/scene'
import { matchSurface } from '../navigation/surfaces'
import type { ActivityFeed } from './activity'

export type FollowCore = { navigation: Pick<AppCore['navigation'], 'getView' | 'subscribe'> }

/** `path` is where the conversation was when the message was written, or null when it had no address yet. */
type Sent = { thread: string; path: string | null }

/** A first message is written here. Its conversation opens afterwards. */
const NEW_MESSAGE = '/channels/new'

/** As many as a browser window remembers (`admin/src/facades/messages/sent-from-window.ts`). */
const KEPT = 50

/**
 * Follows an agent to the page the person asked it to open
 * (`nessie_open_page`, docs/standards/help-and-navigation.md). The agent names
 * the message it answers, so only the device it was written on goes there, and
 * only while the person is still at that conversation.
 */
export class PageFollow {
  private readonly sent = new Map<string, Sent>()
  private core: FollowCore | null = null
  private context: CoreServiceContext | null = null
  private foreground = true
  private stopFollowing: (() => void) | undefined

  constructor(private readonly feed: Pick<ActivityFeed, 'follow'>) {}

  attach(core: FollowCore): void { this.core = core }

  /** A conversation on this device posted a message: `<thread>/<message>`. */
  readonly remember = (value: string): void => {
    const [thread, message] = value.split('/')
    const path = this.here()
    if (!thread || !message || path === null) return
    this.sent.set(message, { thread, path: path === NEW_MESSAGE ? null : path })
    const [oldest] = this.sent.keys()
    if (this.sent.size > KEPT && oldest !== undefined) this.sent.delete(oldest)
    this.watch()
  }

  readonly service: CoreService = { name: 'page-follow', start: context => {
    const { core } = this
    if (!core) throw new Error('Pages are followed before the core that opens them.')
    this.context = context
    const stops = [
      core.navigation.subscribe(() => this.watch()),
      context.onForeground(foreground => {
        this.foreground = foreground
        this.watch()
      }),
    ]
    return () => {
      for (const stop of stops) stop()
      this.context = null
      this.sent.clear()
      this.watch()
    }
  } }

  /** Listens only where an answer could still take the person somewhere. */
  private watch(): void {
    const { context } = this
    const wanted = context !== null && this.foreground && [...this.sent.values()].some(sent => this.at(sent))
    if (wanted === (this.stopFollowing !== undefined)) return
    this.stopFollowing?.()
    this.stopFollowing = wanted ? this.feed.follow(context, {
      event: (name, { messageId, path }) => {
        const sent = name === 'page.open' ? this.sent.get(textOf(messageId)) : undefined
        const page = textOf(path)
        if (sent && this.at(sent) && isAppPagePath(page) && matchSurface(pathnameOf(page))) {
          context.navigation.open(page)
        }
      },
    }) : undefined
  }

  /** A first message moves from the new-message screen to its conversation, whose address names the thread. */
  private at({ path, thread }: Sent): boolean {
    const here = this.here()
    return here !== null && (here === path || here.split('/').includes(thread))
  }

  /** The screen in front. On an iPhone the new-message screen is a sheet, and what it covers is no conversation. */
  private here(): string | null {
    const visit = this.core ? activeVisit(this.core.navigation.getView().state) : null
    return visit ? pathnameOf(visit.address) : null
  }
}
