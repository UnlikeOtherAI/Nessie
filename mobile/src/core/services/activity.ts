import type { CoreServiceContext } from '../contract'
import { fieldsOf, textOf } from '../navigation/read'
import { SessionEndedError } from '../session/request'

export type SocketEvents = { open(): void; message(data: unknown): void; close(): void }
export type OpenSocket = (
  url: string,
  events: SocketEvents,
  protocols?: string[],
) => { send(data: string): void; close(): void }

/** Hears what the server tells this person, wherever they are signed in. */
export type Follower = {
  /** The server listens now. Whatever happened before this was not heard. */
  joined?(): void
  event(name: string, data: Record<string, unknown>): void
  /** The line broke, and another one is on its way. */
  lost?(): void
}

type Parts = {
  apiOrigin: string
  socket: OpenSocket
  wait(milliseconds: number): Promise<void>
  report(error: unknown): void
}

const PING_MS = 30_000
const RETRY_MS = 1_000
const RETRY_LIMIT_MS = 30_000

/**
 * The person's own events, over one socket for everybody in the core who
 * wants them. It is open only while somebody does: the native screens have
 * their own, and a phone in a pocket should have none.
 */
export class ActivityFeed {
  private readonly followers = new Set<Follower>()
  private hangUp: (() => void) | null = null
  private listening = false

  constructor(private readonly parts: Parts) {}

  /** Returns what ends it. Everybody leaves when the person, organisation or team changes. */
  follow(context: CoreServiceContext, follower: Follower): () => void {
    this.followers.add(follower)
    if (!this.hangUp) this.hangUp = this.call(context)
    else if (this.listening) follower.joined?.()
    return () => {
      if (!this.followers.delete(follower) || this.followers.size > 0) return
      this.hangUp?.()
      this.hangUp = null
      this.listening = false
    }
  }

  private call(context: CoreServiceContext): () => void {
    const { apiOrigin, report, socket, wait } = this.parts
    let live = true
    let delay = RETRY_MS
    let connection: ReturnType<OpenSocket> | undefined
    let ping: ReturnType<typeof setInterval> | undefined

    const receive = (data: unknown): void => {
      let value: unknown
      try { value = JSON.parse(textOf(data)) } catch { return }
      const message = fieldsOf(value)
      if (message.type === 'subscribed') {
        delay = RETRY_MS
        this.listening = true
        this.tell(follower => follower.joined?.())
      } else if (message.type === 'event') {
        this.tell(follower => follower.event(textOf(message.event), fieldsOf(message.data)))
      }
    }

    const join = (): void => {
      if (!live) return
      const { me, token } = context.session()
      const scope = { organizationId: me.context.organizationId }
      // Carry the bearer in Sec-WebSocket-Protocol rather than the URL query.
      const address = `${apiOrigin.replace(/^http/, 'ws')}/api/v1/messaging/activity`
      const opened = socket(address, {
        open: () => {
          opened.send(JSON.stringify({
            type: 'set_subscriptions',
            scopes: [
              { kind: 'user', ...scope, userId: me.user.id }, { kind: 'organization', ...scope },
              // A coding session that starts waiting on its owner.
              { kind: 'executor_inventory', ...scope },
            ],
          }))
          ping = setInterval(() => opened.send(JSON.stringify({ type: 'ping' })), PING_MS)
        },
        message: data => { if (live) receive(data) },
        close: () => {
          clearInterval(ping)
          if (!live) return
          this.listening = false
          const pause = delay
          delay = Math.min(RETRY_LIMIT_MS, delay * 2)
          this.tell(follower => follower.lost?.())
          void wait(pause).then(join).catch((error: unknown) => {
            if (!(error instanceof SessionEndedError)) report(error)
          })
        },
      }, ['nessie.bearer', token])
      connection = opened
    }

    join()
    return () => {
      live = false
      clearInterval(ping)
      connection?.close()
    }
  }

  private tell(say: (follower: Follower) => void): void {
    for (const follower of [...this.followers]) say(follower)
  }
}
