import type { ExecutorSessionChanged } from '@nessie/schemas'

/**
 * A stand-in for the `/api/v1/messaging/activity` socket, so the fixture hears
 * `executor.session.changed` through the same subscription the shell opens.
 * It answers the subscription frame with a handshake and nothing else; a test
 * pushes a change with `emit`.
 */
const sockets = new Set<FakeSocket>()

class FakeSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readyState = FakeSocket.CONNECTING

  constructor(readonly url: string) {
    super()
    sockets.add(this)
    setTimeout(() => {
      this.readyState = FakeSocket.OPEN
      this.dispatchEvent(new Event('open'))
    }, 0)
  }

  send(data: string): void {
    const frame = JSON.parse(data) as { type: string }
    if (frame.type === 'set_subscriptions') this.receive({ scopes: [], snapshot: { agents: [] }, type: 'subscribed' })
  }

  close(): void {
    if (this.readyState === FakeSocket.CLOSED) return
    this.readyState = FakeSocket.CLOSED
    sockets.delete(this)
    this.dispatchEvent(new Event('close'))
  }

  receive(message: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))
  }
}

export const installFakeActivitySocket = (): void => {
  window.WebSocket = FakeSocket as unknown as typeof WebSocket
}

export const emitSessionChange = (change: ExecutorSessionChanged): void => {
  for (const socket of sockets) {
    if (socket.readyState === FakeSocket.OPEN) {
      socket.receive({ data: change, event: 'executor.session.changed', ts: new Date().toISOString(), type: 'event' })
    }
  }
}

/** Every open stub socket closes, as a dropped connection does; the shell reconnects on its own. */
export const dropActivitySockets = (): void => {
  for (const socket of [...sockets]) socket.close()
}
