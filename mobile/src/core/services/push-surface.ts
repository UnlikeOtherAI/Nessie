import { NATIVE_UUID_RE } from '@nessie/screen-bar'
import type { CoreService, CoreServiceContext } from '../contract'
import type { AppCore } from '../navigation/app-core'
import { pathnameOf, queryOf } from '../navigation/address'
import { readData } from '../navigation/read'
import { topOf } from '../navigation/reducer'
import type { AttentionWatch } from './attention'
import { startPulse, type Front, type Report } from './pulse'

/** `PushSurface` of the API, as it is written (`packages/schemas/src/identity.ts`). */
export type Surface =
  | { kind: 'channel'; channelId: string; threadId: string; rootMessageId: string | null }
  | { kind: 'project_board'; projectId: string }
  | { kind: 'knowledge_space'; spaceId: string }
  | { kind: 'triggers' }
  | { kind: 'ops_usage' }

const HEARTBEAT = '/api/v1/identity/push-surfaces/heartbeat'
export const SURFACE_MS = 25_000

const isId = (value: string | undefined): value is string => value !== undefined && NATIVE_UUID_RE.test(value)

/** A conversation is on screen while its messages are, and not while its files or its settings are. */
const conversationAt = (rest: readonly string[], channelId: string, feed: string | null): Surface | null => {
  const [threads, thread, replies, root] = rest
  if (rest.length === 0) {
    return feed === null ? null : { kind: 'channel', channelId, threadId: feed, rootMessageId: null }
  }
  if (threads !== 'threads' || !isId(thread)) return null
  if (rest.length === 2) return { kind: 'channel', channelId, threadId: thread, rootMessageId: null }
  return rest.length === 4 && replies === 'replies' && isId(root)
    ? { kind: 'channel', channelId, threadId: thread, rootMessageId: root } : null
}

/**
 * What a person is looking at, among the things a push can be about
 * (`admin/src/lib/push-surface.ts` and the reports of the web's channel page).
 * `feedOf` gives the thread a channel's own address shows.
 */
export const surfaceOf = (address: string, feedOf: (channelId: string) => string | null): Surface | null => {
  const [section, id, ...rest] = pathnameOf(address).slice(1).split('/')
  const tab = new URLSearchParams(queryOf(address)).get('tab')
  if (section === 'channels' && isId(id)) {
    return tab === null || tab === 'messages' ? conversationAt(rest, id, feedOf(id)) : null
  }
  if (section === 'projects' && isId(id)) {
    return rest.length === 1 && rest[0] === 'board' ? { kind: 'project_board', projectId: id } : null
  }
  if (section === 'knowledge-base' && id === 'spaces') {
    const [spaceId, items] = rest
    return isId(spaceId) && (rest.length === 1 || items === 'items') ? { kind: 'knowledge_space', spaceId } : null
  }
  if (section !== 'admin' || rest.length > 0) return null
  if (id === 'automations') return tab === null || tab === 'triggers' ? { kind: 'triggers' } : null
  return id === 'usage' ? { kind: 'ops_usage' } : null
}

type Parts = {
  front: Front
  /** Names this run of the app. The server keeps one answer for each. */
  clientId: string
  feeds: Pick<AttentionWatch, 'feedOf' | 'onFeeds'>
  report: Report
}

/**
 * Tells the server which conversation is open, so that no device of this
 * person rings for what they are reading. The answer holds for a short while
 * only, and the app takes it back when it leaves the front.
 */
export class PushSurfaceReporter {
  private core: Pick<AppCore, 'navigation'> | null = null
  /** Later always wins, also over a request that arrives late (`push-surface-presence.ts` of the API). */
  private sequence = 0

  constructor(private readonly parts: Parts) {}

  attach(core: Pick<AppCore, 'navigation'>): void { this.core = core }

  readonly service: CoreService = { name: 'push surface', start: context => {
    if (!this.core) throw new Error('The open screen is reported before the core that opens it.')
    return this.follow(this.core, context)
  } }

  private follow(core: Pick<AppCore, 'navigation'>, context: CoreServiceContext): () => void {
    const { clientId, feeds, front, report } = this.parts
    const shown = (): Surface | null => {
      const { state } = core.navigation.getView()
      const top = topOf(state)
      return top && !state.sheet ? surfaceOf(top.address, feeds.feedOf) : null
    }
    const send = async (surface: Surface | null): Promise<void> => {
      this.sequence = Math.max(this.sequence + 1, front.clock.now() * 1000)
      await readData(context.request, HEARTBEAT, {
        method: 'POST', body: { clientId, sequence: String(this.sequence), surface },
      })
    }
    let said = JSON.stringify(shown())
    const pulse = startPulse({
      context, front, report, every: SURFACE_MS,
      run: () => {
        const surface = shown()
        said = JSON.stringify(surface)
        return send(surface)
      },
      leave: () => send(null),
    })
    const look = (): void => { if (JSON.stringify(shown()) !== said) pulse.again() }
    const stops = [core.navigation.subscribe(look), feeds.onFeeds(look), pulse.stop]
    return () => { for (const stop of stops) stop() }
  }
}
