/** The part of the DOM event model the hosted Admin code uses. Nothing here is put on the global object. */

export type HostEventInit = { cancelable?: boolean }

export class HostEvent {
  readonly cancelable: boolean
  readonly timeStamp = Date.now()
  defaultPrevented = false
  stopped = false
  target: unknown = null

  constructor(readonly type: string, init: HostEventInit = {}) {
    this.cancelable = init.cancelable === true
  }

  preventDefault(): void {
    if (this.cancelable) this.defaultPrevented = true
  }

  /** There is no tree to travel, so only the other listeners of one target can be stopped. */
  stopPropagation(): void { /* No parent hears an event. */ }

  stopImmediatePropagation(): void {
    this.stopped = true
  }
}

export class HostCustomEvent<Detail = unknown> extends HostEvent {
  readonly detail: Detail | null

  constructor(type: string, init: HostEventInit & { detail?: Detail } = {}) {
    super(type, init)
    this.detail = init.detail ?? null
  }
}

type Listener = ((event: HostEvent) => void) | { handleEvent(event: HostEvent): void }
type ListenerOptions = boolean | { once?: boolean; signal?: AbortSignal | null }

export class HostEventTarget {
  private readonly listeners = new Map<string, Map<Listener, { once: boolean }>>()

  addEventListener(type: string, listener: Listener | null, options?: ListenerOptions): void {
    const { once = false, signal } = typeof options === 'object' ? options : {}
    if (!listener || signal?.aborted) return
    const own = this.listeners.get(type) ?? new Map<Listener, { once: boolean }>()
    if (own.has(listener)) return
    own.set(listener, { once })
    this.listeners.set(type, own)
    signal?.addEventListener('abort', () => this.removeEventListener(type, listener), { once: true })
  }

  removeEventListener(type: string, listener: Listener | null): void {
    if (listener) this.listeners.get(type)?.delete(listener)
  }

  /** False when a listener cancelled the event, as in a browser. */
  dispatchEvent(event: HostEvent): boolean {
    event.target = this
    const own = this.listeners.get(event.type)
    for (const [listener, { once }] of [...own ?? []]) {
      if (event.stopped) break
      if (!own?.has(listener)) continue
      if (once) own.delete(listener)
      try {
        if (typeof listener === 'function') listener.call(this, event)
        else listener.handleEvent(event)
      } catch (error) {
        // One listener's failure must not keep the event from the others. It still reaches the app's handler.
        setTimeout(() => { throw error }, 0)
      }
    }
    return !event.defaultPrevented
  }
}
