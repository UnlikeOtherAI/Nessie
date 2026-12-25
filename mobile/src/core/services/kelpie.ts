import {
  KelpieHostSessionSchema, NativeKelpieCapabilitySchema, NativeKelpieHostRequestSchema, type KelpieHostSession,
} from '@nessie/schemas/kelpie-host'
import type { CoreService, CoreServiceContext } from '../contract'
import { readData, ReadRefusedError } from '../navigation/read'
import { SessionEndedError } from '../session/request'
import { hexOf } from '../sign-in/secrets'
import type { ActivityFeed } from './activity'
import { watchPresentations } from './kelpie-presentation'

/** `modules/nessie-kelpie`: Kelpie, with its own browser engine, behind a message channel. */
export type KelpieNative = {
  prepare(): Promise<{ protocolVersion: number; nonce: string } | null>
  receive(message: string): Promise<void>
  retire(): Promise<void>
  addListener(event: 'onHostRequest', listener: (event: { message: string }) => void): { remove(): void }
}

/** What the core asks of the browser on this device. */
export type DeviceBrowser = {
  /** What a message sent from this device names as its browser. Null: this device has none. */
  clientId(): string | null
  /** Shows the browser. Rejects when it cannot. */
  open(): Promise<void>
  /** The conversation `screen` shows, or '' once it shows none. */
  show(screen: string, thread: string): void
  /** Hears that `clientId` answers differently now. */
  changes(listener: () => void): void
}

/** What the browser's own menu asks of the app. */
export type KelpieShell = {
  showAccounts(): void
  signOut(): Promise<void>
  signOutFailed(): void
}

type Parts = {
  native: KelpieNative | null
  random(count: number): Uint8Array
  wait(milliseconds: number): Promise<void>
  feed: Pick<ActivityFeed, 'follow'>
  report(error: unknown): void
}

type Outgoing =
  | { action: 'openLocal'; profile: { subject: string; session: string } }
  | { action: 'authorize' | 'session'; grant: KelpieHostSession }
  | { action: 'deauthorize' }
  | { action: 'reject'; status: number }

/** The browser profile that is open: whose it is, and the name it gives its own requests. */
type Opened = { subject: string; session: string; installationId?: string; connecting?: Promise<void> }

const SESSION = '/api/v1/integrations/kelpie/session'

const uuidOf = (bytes: Uint8Array): string => {
  const hex = hexOf(bytes)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Hosts Kelpie for the person signed in: what the hidden page did for it
 * (`admin/src/bridges/NativeKelpieBridge.tsx`), in the same messages. The
 * grant it fetches holds an access token. It goes to the native module and
 * nowhere else.
 */
export class KelpieHost implements DeviceBrowser {
  private readonly client: string
  private context: CoreServiceContext | null = null
  private shell: KelpieShell | null = null
  private person: string | null = null
  private nonce: string | null = null
  private supported: boolean | null = null
  private opened: Opened | null = null
  private run = 0
  private epoch = 0
  private foreground = true
  /** The native half takes one change of its binding at a time. */
  private binding: Promise<void> = Promise.resolve()
  private turn: Promise<unknown> = Promise.resolve()
  private readonly threads = new Map<string, string>()
  private watching: string | null = null
  private stopWatching: (() => void) | undefined
  private readonly listeners = new Set<() => void>()

  constructor(private readonly parts: Parts) {
    this.client = uuidOf(parts.random(16))
    parts.native?.addListener('onHostRequest', this.requested)
  }

  readonly service: CoreService = { name: 'browser', start: context => this.start(context) }

  attach(shell: KelpieShell): void { this.shell = shell }

  /** Named before the native half has answered, so the first screen already has it. */
  clientId(): string | null {
    return this.parts.native && this.context && this.supported !== false ? this.client : null
  }

  changes(listener: () => void): void { this.listeners.add(listener) }

  async open(): Promise<void> {
    const opened = await this.present()
    // The browser is usable at once. Only an assistant needs the server to have allowed it.
    opened.connecting?.catch(this.failed)
  }

  show(screen: string, thread: string): void {
    this.threads.delete(screen)
    if (thread) this.threads.set(screen, thread)
    this.watch()
  }

  private start(context: CoreServiceContext): () => void {
    if (!this.parts.native) return () => {}
    const run = ++this.run
    const { me } = context.session()
    const person = JSON.stringify([me.user.id, me.auth?.uoaSubject])
    if (this.person !== null && this.person !== person) this.reset()
    else if (this.opened) {
      // The browser keeps its tabs across teams; the last team's permission does not go with it.
      this.opened.connecting = undefined
      this.send({ action: 'deauthorize' }).catch(this.failed)
    }
    this.person = person
    this.context = context
    void this.prepare()
    const stopForeground = context.onForeground(foreground => {
      this.foreground = foreground
      if (foreground) void this.prepare()
      this.watch()
    })
    return () => {
      stopForeground()
      this.context = null
      this.threads.clear()
      this.watch()
      // Another team starts at once. When nothing does, the person has left this device.
      void this.parts.wait(0).then(() => {
        if (run !== this.run) return
        this.person = null
        this.reset()
      })
    }
  }

  private prepare(): Promise<void> {
    const { native } = this.parts
    const epoch = this.epoch
    this.binding = this.binding.then(async () => {
      if (!native || this.nonce || epoch !== this.epoch) return
      const prepared = await native.prepare()
      if (epoch !== this.epoch) return
      const capability = NativeKelpieCapabilitySchema.safeParse(prepared && {
        protocolVersion: prepared.protocolVersion, nonce: prepared.nonce,
      })
      const before = this.clientId()
      this.supported = capability.success
      if (capability.success) this.nonce = capability.data.nonce
      if (before !== this.clientId()) {
        for (const changed of [...this.listeners]) changed()
        this.watch()
      }
    }).catch(this.failed)
    return this.binding
  }

  /** Closes the browser and forgets the binding. The next use prepares a new one. */
  private reset(): void {
    this.epoch += 1
    this.nonce = null
    this.opened = null
    const { native } = this.parts
    this.binding = this.binding.then(() => native?.retire()).catch(this.failed)
  }

  private present(): Promise<Opened> {
    const next = this.turn.then(() => this.presentNow())
    this.turn = next.catch(() => undefined)
    return next
  }

  private async presentNow(): Promise<Opened> {
    await this.prepare()
    const context = this.context
    if (!context || !this.nonce) throw new Error('This device has no browser to open.')
    const subject = context.session().me.auth?.uoaSubject
    if (!subject) throw new Error('The browser needs a signed-in Nessie account.')
    const opened = this.opened?.subject === subject ? this.opened
      : { subject, session: hexOf(this.parts.random(32)) }
    this.opened = opened
    try {
      await this.send({ action: 'openLocal', profile: { subject, session: opened.session } })
    } catch (error) {
      if (this.opened === opened) this.reset()
      throw error
    }
    opened.connecting ??= this.authorize(opened).finally(() => { opened.connecting = undefined })
    return opened
  }

  /** For an assistant: the browser is up and the server has allowed this team to drive it. */
  private readonly connect = async (): Promise<string> => {
    const opened = await this.present()
    await opened.connecting
    if (!opened.installationId) throw new Error('The browser did not say which installation it is.')
    return opened.installationId
  }

  private async authorize(opened: Opened): Promise<void> {
    try {
      const grant = await this.grant()
      if (this.opened !== opened || grant.subject !== opened.subject) throw new SessionEndedError()
      await this.send({ action: 'authorize', grant })
    } catch (error) {
      if (this.opened === opened) await this.send({ action: 'deauthorize' }).catch(this.failed)
      throw error
    }
  }

  private async grant(): Promise<KelpieHostSession> {
    if (!this.context) throw new SessionEndedError()
    const grant = KelpieHostSessionSchema.safeParse(
      await readData(this.context.request, SESSION, { method: 'POST', body: {} }))
    // The parse error could quote what it read, and this holds a token.
    if (!grant.success) throw new Error('The server gave a browser session this app cannot use.')
    return grant.data
  }

  private async send(message: Outgoing, requestId = uuidOf(this.parts.random(16))): Promise<void> {
    const { native } = this.parts
    if (!native || !this.nonce) throw new Error('This device has no browser to tell.')
    await native.receive(JSON.stringify({
      type: 'nessie:kelpie', protocolVersion: 1, nonce: this.nonce, requestId, ...message,
    }))
  }

  private readonly requested = ({ message }: { message: string }): void => {
    let value: unknown
    try { value = JSON.parse(message) } catch { return }
    const parsed = NativeKelpieHostRequestSchema.safeParse(value)
    const opened = this.opened
    if (!parsed.success || !opened || parsed.data.nonce !== this.nonce || parsed.data.session !== opened.session) return
    const request = parsed.data
    if (request.action === 'connection') opened.installationId = request.installationId
    else if (request.action === 'signIn') this.shell?.showAccounts()
    else if (request.action === 'signOut') this.signOut()
    else this.renew(opened, request.requestId).catch(this.failed)
  }

  private async renew(opened: Opened, requestId: string): Promise<void> {
    try {
      const grant = await this.grant()
      if (this.opened === opened) await this.send({ action: 'session', grant }, requestId)
    } catch (error) {
      if (this.opened !== opened) return
      const status = error instanceof ReadRefusedError ? error.status : 503
      await this.send({ action: 'reject', status }, requestId)
    }
  }

  private signOut(): void {
    this.reset()
    this.shell?.showAccounts()
    this.shell?.signOut().catch(error => {
      this.failed(error)
      this.shell?.signOutFailed()
    })
  }

  /** Listens for an assistant's request to open the browser, for the conversation on screen. */
  private watch(): void {
    const { context } = this
    const thread = this.foreground ? [...this.threads.values()].at(-1) : undefined
    const clientId = this.clientId()
    const key = context && thread && clientId ? `${context.session().generation}:${thread}` : null
    if (key === this.watching) return
    this.watching = key
    this.stopWatching?.()
    this.stopWatching = undefined
    if (!context || !thread || !clientId) return
    const { feed, wait } = this.parts
    this.stopWatching = watchPresentations({
      context, threadId: thread, clientId, feed, wait, connect: this.connect, report: this.failed,
    })
  }

  /** The account or team changed under a request. Whatever replaced it asks for itself. */
  private readonly failed = (error: unknown): void => {
    if (!(error instanceof SessionEndedError)) this.parts.report(error)
  }
}
