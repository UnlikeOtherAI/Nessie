import type { RegisterDeviceRequest } from '@nessie/schemas/devices'
import type { CoreService, CoreServiceContext } from '../contract'
import { fieldsOf, readData, ReadRefusedError, textOf } from '../navigation/read'
import { SessionEndedError } from '../session/request'
import { hexOf, type SecretKeep } from '../sign-in/secrets'

export type PushRegistration =
  Pick<RegisterDeviceRequest, 'platform' | 'token' | 'appVersion' | 'apnsEnvironment' | 'liveProgress'>

/** The system's side of notifications. */
export type PushSource = {
  /** Asks for permission when the person can still be asked, then reads the token. Null: no notifications here. */
  read(): Promise<PushRegistration | null>
  /** The system replaced the token, or what live progress reaches this phone through. */
  onChange(listener: (registration: PushRegistration) => void): () => void
  /** Gives the token up, so nothing sent to it arrives any more. The next `read` asks for one again. */
  giveUp(): Promise<void>
}

type Parts = {
  source: PushSource
  secrets: Pick<SecretKeep, 'pushKey' | 'keepPushKey'>
  random(count: number): Uint8Array
  wait(milliseconds: number): Promise<void>
  report(error: unknown): void
}

const DEVICES = '/api/v1/messaging/devices'
/** How long a sign-out waits for the server to stop its notifications, and then for the system. */
export const PUSH_REMOVAL_MS = 3000

/**
 * This phone, as the server sends notifications to it.
 *
 * The server keeps one row for each token and moves it between accounts and
 * teams only with the proof it handed out last, or with the recovery key this
 * app made before it first registered. So another account that opens takes the
 * phone over by registering: there is never a moment without an owner, and an
 * account that could not be opened loses nothing.
 */
export class PushDevice {
  /** The token the server was last told of, whether or not its answer arrived. */
  private told: string | null = null
  /** What the server last took from this phone, null until it answered. */
  private held: string | null = null
  /** The token that belongs to somebody else for as long as this account is open. */
  private refused: string | null = null
  private run = 0
  /** One request at a time: a registration that is still on its way must not outlive the removal after it. */
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly parts: Parts) {}

  readonly service: CoreService = { name: 'push', start: context => this.start(context) }

  private start(context: CoreServiceContext): () => void {
    const { report, source } = this.parts
    const run = ++this.run
    this.held = null
    this.refused = null
    const register = (registration: PushRegistration): void => {
      this.queue = this.queue.then(() => run === this.run ? this.register(context, registration) : undefined)
        .catch(this.failed)
    }
    const read = (): void => {
      source.read().then(registration => { if (registration && run === this.run) register(registration) })
        .catch(report)
    }
    read()
    const stops = [
      source.onChange(registration => { if (run === this.run) register(registration) }),
      // Notifications may have been allowed in the system's settings meanwhile, or the server was away.
      context.onForeground(foreground => {
        if (foreground && run === this.run && this.held === null && this.refused === null) read()
      }),
    ]
    return () => {
      if (run === this.run) this.run += 1
      for (const stop of stops) stop()
    }
  }

  /**
   * Ends the notifications of the account that is about to be signed out,
   * while its bearer can still ask for it. Without the server the phone gives
   * its token up instead. It never fails, and it never holds a sign-out long.
   */
  async remove(request: CoreServiceContext['request']): Promise<void> {
    this.run += 1
    const { report, source, wait } = this.parts
    let removed = false
    const removal = this.queue.then(async () => {
      if (this.told === null) return
      const response = await request(`${DEVICES}/${encodeURIComponent(this.told)}`, { method: 'DELETE' })
      if (!response.ok) throw new ReadRefusedError(response.status, null)
      removed = true
    }).catch(this.failed)
    await Promise.race([removal, wait(PUSH_REMOVAL_MS)])
    this.told = null
    this.held = null
    if (!removed) await Promise.race([source.giveUp().catch(report), wait(PUSH_REMOVAL_MS)])
  }

  private async register(context: CoreServiceContext, registration: PushRegistration): Promise<void> {
    const offered = JSON.stringify(registration)
    if (this.held === null ? registration.token === this.refused : offered === this.held) return
    const { random, secrets, source } = this.parts
    let deviceRecoveryKey = await secrets.pushKey('push-recovery-key')
    if (deviceRecoveryKey === null) {
      // Kept before it is sent, so a lost answer does not cost this phone its place.
      deviceRecoveryKey = hexOf(random(32))
      await secrets.keepPushKey('push-recovery-key', deviceRecoveryKey)
    }
    const ownershipProof = await secrets.pushKey('push-ownership-proof')
    this.told = registration.token
    try {
      const device = fieldsOf(await readData(context.request, DEVICES, {
        method: 'POST',
        body: { ...registration, deviceRecoveryKey, ...(ownershipProof === null ? {} : { ownershipProof }) },
      }))
      const issued = textOf(device.ownershipProof)
      if (issued) await secrets.keepPushKey('push-ownership-proof', issued)
      this.held = offered
    } catch (error) {
      if (!(error instanceof ReadRefusedError) || error.code !== 'DEVICE_OWNERSHIP_PROOF_REQUIRED') throw error
      // The version before this one registered the token and took its keys along. The person it belongs to
      // has them replaced by signing in again. For anybody else a new token starts afresh.
      const first = this.refused === null
      this.refused = registration.token
      this.told = null
      await source.giveUp()
      if (!first) throw error
      const next = await source.read()
      if (next !== null && next.token !== registration.token) return this.register(context, next)
      // iOS hands out the same token. What the server still sends to it is not for the person who is here.
      await source.giveUp()
      throw error
    }
  }

  /** The account changed while a request was on its way. The next one registers for itself. */
  private readonly failed = (error: unknown): void => {
    if (!(error instanceof SessionEndedError)) this.parts.report(error)
  }
}
