import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { link, lstat, open, readFile, readdir, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import type { LocalInferenceResourceControl, LocalInferenceTermination } from '@nessie/schemas'
import { ExecutorInferenceSourceSchema, LocalInferenceTerminationSchema } from '@nessie/schemas'
import { sameChatgptSource, type ChatgptInferenceSource } from './chatgpt-auth-provider.js'

import {
  ensureOwnerOnlyStateDirectory, assertOwnerOnlyStatePath, secureOwnerOnlyStateFile, type StateSecurityDeps,
} from './state-security.js'

type CoordinatorState = {
  capacity: number; controlRevision: number; paused: boolean; resourceId: string | null
  pendingAction: 'pause' | 'resume' | null
}
type Slot = {
  owner: string
  hostId: string | null
  pid: number
  state: 'reserved' | 'running' | 'confirmed' | 'uncertain'
  termination: LocalInferenceTermination | null
  /** When the poll token was issued; absent on a slot written before it was recorded. */
  reservedAt?: number
}

type PollIntent = { hostId: string; pid: number; expiresAt: number }
const POLL_INTENT_TTL_MS = 5_000
const MAX_POLL_INTENTS = 256
/**
 * A reservation is a poll token, not a generation: nothing has been invoked
 * before `bind`. The server settles a never-accepted lease within a minute
 * and an attempt within five, so a token another host still holds after this
 * long is settled or stuck on the server either way, and it may not keep the
 * machine's one slot from the host that is polling.
 */
export const STALE_RESERVATION_MS = 5 * 60_000

/** The slot a lease pointed at was reclaimed or settled by another transport. */
export class LocalInferenceSlotFencedError extends Error {
  override readonly name = 'LocalInferenceSlotFencedError'
  constructor() { super('Local inference slot was fenced.') }
}

const pollIntentsAreValid = (value: unknown): value is PollIntent[] => {
  if (!Array.isArray(value) || value.length > MAX_POLL_INTENTS) return false
  const hosts = new Set<string>()
  return value.every((candidate: unknown) => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false
    const intent = candidate as PollIntent
    if (Object.keys(candidate).length !== 3 || typeof intent.hostId !== 'string'
      || intent.hostId.length === 0 || intent.hostId.length > 128 || hosts.has(intent.hostId)
      || !Number.isSafeInteger(intent.pid) || intent.pid < 1
      || !Number.isSafeInteger(intent.expiresAt) || intent.expiresAt < 1) return false
    hosts.add(intent.hostId)
    return true
  })
}

export type LocalInferenceCoordinatorLease = {
  requestId: string
  abandonPoll: () => Promise<void>
  bind: (termination: Omit<LocalInferenceTermination, 'confirmed'>) => Promise<void>
  finish: (confirmed: boolean) => Promise<void>
  releaseIdle: () => Promise<void>
}

const stateIsValid = (value: unknown): value is CoordinatorState => {
  if (!value || typeof value !== 'object') return false
  const state = value as CoordinatorState
  return Number.isInteger(state.capacity) && state.capacity >= 1 && state.capacity <= 16
    && Number.isInteger(state.controlRevision) && state.controlRevision >= 0
    && typeof state.paused === 'boolean' && (state.resourceId === null || typeof state.resourceId === 'string')
    && (state.pendingAction === null || state.pendingAction === 'pause' || state.pendingAction === 'resume')
}

const slotIsValid = (value: unknown): value is Slot => {
  if (!value || typeof value !== 'object') return false
  const slot = value as Slot
  return typeof slot.owner === 'string' && Number.isSafeInteger(slot.pid) && slot.pid >= 0
    && (slot.hostId === null || typeof slot.hostId === 'string')
    && ['reserved', 'running', 'confirmed', 'uncertain'].includes(slot.state)
    && (slot.termination === null || LocalInferenceTerminationSchema.safeParse(slot.termination).success)
    && (slot.reservedAt === undefined || Number.isSafeInteger(slot.reservedAt) && slot.reservedAt >= 0)
}

const processIsAlive = (pid: number): boolean => {
  if (pid < 1) return false
  try { process.kill(pid, 0); return true }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH' }
}

/**
 * The same coordinator is opened by Desktop and every paired executor under
 * this OS account. Neither API origin, org, model nor executor chooses its path.
 * A physical slot has no timeout. Death of its process proves nothing about an
 * Ollama request accepted over HTTP, so abandoned physical slots stay occupied.
 * Cloud pools instead retain durable unconfirmed receipts while releasing only
 * local transport capacity; they never infer provider stop or usage settlement.
 */
export class LocalInferenceCoordinator {
  private constructor(
    private readonly directory: string,
    private readonly security: StateSecurityDeps,
    readonly identity: { privateKey: string; publicKey: string },
    private readonly now: () => number,
    readonly inferenceSource?: ChatgptInferenceSource,
  ) {}

  static async open(
    options: { directory?: string; security?: StateSecurityDeps; now?: () => number } = {},
  ): Promise<LocalInferenceCoordinator> {
    return this.openResource(options)
  }

  /** A distinct cloud transport pool; it never proves provider stop or usage settlement. */
  static async openChatgpt(
    source: ChatgptInferenceSource,
    options: { directory?: string; security?: StateSecurityDeps; now?: () => number } = {},
  ): Promise<LocalInferenceCoordinator> {
    const parsed = ExecutorInferenceSourceSchema.parse(source)
    if (parsed.kind !== 'chatgpt') throw new Error('ChatGPT resource requires an exact profile source.')
    return this.openResource({ ...options, directory: options.directory ?? join(homedir(), '.nessie',
      'personal-inference', 'cloud-capacity', parsed.profileId, String(parsed.accountGeneration), String(parsed.consentRevision)) }, parsed)
  }

  private static async openResource(
    options: { directory?: string; security?: StateSecurityDeps; now?: () => number },
    source?: ChatgptInferenceSource,
  ): Promise<LocalInferenceCoordinator> {
    const security = options.security ?? {}
    const directory = await ensureOwnerOnlyStateDirectory(
      options.directory ?? join(homedir(), '.nessie', 'local-inference'), security,
    )
    const path = join(directory, 'resource-key.json')
    const temporary = `${path}.${randomUUID()}.new`
    try {
      const file = await open(temporary, 'wx', 0o600)
      try {
        const keys = generateKeyPairSync('ed25519')
        await file.writeFile(JSON.stringify({
          privateKey: keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
          publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
        }))
        await file.sync()
      } finally { await file.close() }
      await secureOwnerOnlyStateFile(temporary, security)
      // Publishing only a complete key avoids a second process reading the
      // empty interval between exclusive creation and the first write.
      await link(temporary, path)
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
    finally { await unlink(temporary).catch(() => undefined) }
    await assertOwnerOnlyStatePath(path, 'file', security)
    const identity = JSON.parse(await readFile(path, 'utf8')) as { privateKey: string; publicKey: string }
    if (typeof identity.privateKey !== 'string' || typeof identity.publicKey !== 'string') {
      throw new Error('Local inference resource identity needs repair.')
    }
    const coordinator = new LocalInferenceCoordinator(directory, security, identity, options.now ?? Date.now, source)
    await coordinator.mutate(async () => {
      const storedSource = await coordinator.read('source.json')
      if (source) {
        if (storedSource !== null && JSON.stringify(storedSource) !== JSON.stringify(source)) {
          throw new Error('ChatGPT capacity source needs repair.')
        }
        if (storedSource === null) {
          // A pre-existing physical control must never be reinterpreted as cloud.
          if (await coordinator.read('control.json') !== null) throw new Error('Inference capacity source needs repair.')
          await coordinator.replace('source.json', source)
        }
      } else if (storedSource !== null) throw new Error('A cloud resource cannot become physical Ollama capacity.')
      if (await coordinator.read('control.json') === null) {
        await coordinator.replace('control.json', { capacity: 1, controlRevision: 0, paused: false, resourceId: null, pendingAction: null })
      }
    })
    return coordinator
  }

  async control(): Promise<CoordinatorState> {
    const state = await this.read('control.json')
    if (!stateIsValid(state)) throw new Error('Local inference resource control needs repair.')
    return state
  }

  async syncControl(control: LocalInferenceResourceControl, acknowledgedAction?: 'pause' | 'resume'): Promise<void> {
    this.assertSource(control.inferenceSource)
    await this.mutate(async () => {
      const current = await this.control()
      if (current.resourceId !== null && current.resourceId !== control.resourceId) {
        throw new Error('This OS account is already enrolled with a different inference resource.')
      }
      if (control.controlRevision < current.controlRevision) return
      await this.replace('control.json', {
        capacity: control.capacity, controlRevision: control.controlRevision,
        paused: current.pendingAction === 'pause' && acknowledgedAction !== 'pause' || control.paused,
        resourceId: control.resourceId,
        pendingAction: current.pendingAction === acknowledgedAction ? null : current.pendingAction,
      })
    })
  }

  /** An offline pause is durable before contacting Nessie; only explicit resume clears it. */
  async pause(): Promise<void> {
    await this.mutate(async () => {
      await this.replace('control.json', { ...await this.control(), paused: true, pendingAction: 'pause' })
    })
  }

  async resume(): Promise<void> {
    await this.mutate(async () => { await this.replace('control.json', { ...await this.control(), pendingAction: 'resume' }) })
  }

  /** Called only after the person explicitly confirms their Ollama requests stopped. */
  async confirmStopped(): Promise<void> {
    if (this.inferenceSource) throw new Error('Cloud transport release cannot confirm provider termination.')
    await this.mutate(async () => {
      for (let index = 0; index < 16; index += 1) {
        const name = `slot-${index}.json`
        const slot = await this.read(name)
        if (slot === null) continue
        if (!slotIsValid(slot)) throw new Error('Local inference slot metadata needs repair.')
        if (slot.state === 'reserved' && slot.hostId) {
          throw new Error('Reconnect the original host to reconcile its pending poll before confirming termination.')
        }
        if (['reserved', 'running'].includes(slot.state) && processIsAlive(slot.pid)) {
          throw new Error('A Nessie host still owns an active request. Stop that host before confirming termination.')
        }
        if (slot.termination) {
          await this.replace(name, { ...slot, state: 'confirmed', termination: { ...slot.termination, confirmed: true } })
        } else await unlink(join(this.directory, name))
      }
    })
  }

  async healthReason(): Promise<'termination_uncertain' | null> {
    if (this.inferenceSource) return null
    for (let index = 0; index < 16; index += 1) {
      const slot = await this.read(`slot-${index}.json`)
      if (slot === null) continue
      if (!slotIsValid(slot) || slot.state === 'uncertain'
        || slot.state === 'running' && !processIsAlive(slot.pid)) return 'termination_uncertain'
    }
    return null
  }

  async acquire(hostId?: string): Promise<LocalInferenceCoordinatorLease | null> {
    return this.mutate(async () => {
      if (this.inferenceSource) {
        await this.reconcileCloudSlots()
        if ((await this.cloudTerminationNames()).length >= 1024) return null
      }
      for (let index = 0; index < 16; index += 1) {
        const name = `slot-${index}.json`
        const slot = await this.read(name)
        if (!slotIsValid(slot) || slot.state !== 'reserved' || slot.termination) continue
        // A dead process with a reserved slot has never invoked Ollama: bind is
        // durable before invocation. Reuse that poll token to learn whether the
        // server committed its admission before the response was interrupted.
        if (hostId && slot.hostId === hostId && (slot.pid === 0 || !processIsAlive(slot.pid))) {
          await this.replace(name, { ...slot, pid: process.pid })
          return this.lease(name, slot.owner)
        }
        // Another host's token that was never bound in all this time is not
        // being reconciled by anyone; its lease is fenced from here on.
        if (await this.reservationIsStale(name, slot)) await unlink(join(this.directory, name))
      }
      const control = await this.control()
      if (control.paused || await this.healthReason()) return null
      // Count all slots, including those above a newly lowered limit: lowering
      // capacity drains existing calls rather than admitting under new indices.
      let occupied = 0
      const empty: number[] = []
      for (let index = 0; index < 16; index += 1) {
        if (await this.read(`slot-${index}.json`) === null) empty.push(index)
        else occupied += 1
      }
      const index = empty[0]
      if (!await this.takePollTurn(hostId, occupied < control.capacity && index !== undefined)) return null
      if (index === undefined) return null
      const name = `slot-${index}.json`
      const owner = randomUUID()
      await this.replace(name, { owner, hostId: hostId ?? null, pid: process.pid, state: 'reserved',
        termination: null, reservedAt: this.now() } satisfies Slot)
      return this.lease(name, owner)
    })
  }

  /** A slot written before `reservedAt` existed is dated by its last write. */
  private async reservationIsStale(name: string, slot: Slot): Promise<boolean> {
    const reservedAt = slot.reservedAt ?? (await lstat(join(this.directory, name))).mtimeMs
    return this.now() - reservedAt > STALE_RESERVATION_MS
  }

  /** Only unserved scheduling intent expires; a physical reservation never does. */
  private async takePollTurn(hostId: string | undefined, available: boolean): Promise<boolean> {
    const name = 'poll-waiters.json'
    const stored = await this.read(name, pollIntentsAreValid) as PollIntent[] | null
    const now = this.now()
    const waiting = (stored ?? []).filter((intent) => intent.expiresAt > now && processIsAlive(intent.pid))
    const first = waiting[0]
    const admitted = available && (first === undefined || first.hostId === hostId)
    if (admitted) {
      if (first) waiting.shift()
    } else if (hostId) {
      const existing = waiting.findIndex((intent) => intent.hostId === hostId)
      const refreshed = { hostId, pid: process.pid, expiresAt: now + POLL_INTENT_TTL_MS }
      if (existing >= 0) waiting[existing] = refreshed
      else {
        if (waiting.length >= MAX_POLL_INTENTS) throw new Error('Too many local inference hosts are waiting to poll.')
        waiting.push(refreshed)
      }
    }
    // Uncontended polling writes no intent file. A refused/failed reservation
    // may lose only its scheduling turn; it has not contacted the server yet.
    if (JSON.stringify(stored ?? []) !== JSON.stringify(waiting)) {
      if (waiting.length) await this.replace(name, waiting)
      else await unlink(join(this.directory, name))
    }
    return admitted
  }

  private lease(name: string, owner: string): LocalInferenceCoordinatorLease {
    const update = async (fn: (slot: Slot) => Promise<void>): Promise<void> => this.mutate(async () => {
      const slot = await this.read(name)
      if (!slotIsValid(slot) || slot.owner !== owner) throw new LocalInferenceSlotFencedError()
      await fn(slot)
    })
    return {
      requestId: owner,
      abandonPoll: () => update(async (slot) => {
        if (slot.state === 'reserved') await this.replace(name, { ...slot, pid: 0 })
      }),
      bind: (termination) => update(async (slot) => {
        this.assertSource(termination.inferenceSource)
        if (slot.state !== 'reserved' || slot.termination) throw new Error('Local inference slot is already bound.')
        await this.replace(name, { ...slot, state: 'running', termination: { ...termination, confirmed: false } })
      }),
      finish: (confirmed) => update(async (slot) => {
        if (!slot.termination) throw new Error('Local inference slot is not bound.')
        if (this.inferenceSource) {
          await this.queueCloudTermination(name, { ...slot, termination: { ...slot.termination, confirmed } })
          return
        }
        await this.replace(name, {
          ...slot, state: confirmed ? 'confirmed' : 'uncertain', termination: { ...slot.termination, confirmed },
        })
      }),
      releaseIdle: () => update(async (slot) => {
        if (slot.state !== 'reserved' || slot.termination) throw new Error('An active local inference slot cannot expire.')
        await unlink(join(this.directory, name))
      }),
    }
  }

  /** Replay terminal confirmations before opening another slot after a restart. */
  async flushTerminations(submit: (termination: LocalInferenceTermination) => Promise<void>): Promise<void> {
    if (this.inferenceSource) {
      await this.mutate(() => this.reconcileCloudSlots())
      const names = await this.cloudTerminationNames()
      for (const name of names) {
        const value = LocalInferenceTerminationSchema.parse(await this.read(name))
        this.assertSource(value.inferenceSource)
        await submit(value)
        await this.mutate(async () => {
          if (await this.read(name) !== null) await unlink(join(this.directory, name))
        })
      }
      return
    }
    for (let index = 0; index < 16; index += 1) {
      const name = `slot-${index}.json`
      const slot = await this.read(name)
      if (!slotIsValid(slot) || !slot.termination || !['confirmed', 'uncertain'].includes(slot.state)) continue
      await submit(slot.termination)
      if (slot.state !== 'confirmed') continue
      await this.mutate(async () => {
        const current = await this.read(name)
        if (slotIsValid(current) && current.owner === slot.owner && current.state === 'confirmed') {
          await unlink(join(this.directory, name))
        }
      })
    }
  }

  private assertSource(source: LocalInferenceTermination['inferenceSource']): void {
    if (this.inferenceSource ? source?.kind !== 'chatgpt' || !sameChatgptSource(this.inferenceSource, source)
      : source?.kind === 'chatgpt') throw new Error('Inference resource source does not match its capacity pool.')
  }

  private async cloudTerminationNames(): Promise<string[]> {
    const names = (await readdir(this.directory)).filter((name) => /^termination-[a-f0-9-]{36}\.json$/.test(name))
    if (names.length > 1024) throw new Error('Cloud termination reconciliation needs repair.')
    return names
  }

  /** Persist the unknown/confirmed receipt before releasing only the local transport slot. */
  private async queueCloudTermination(name: string, slot: Slot): Promise<void> {
    if (!slot.termination) throw new Error('Cloud inference slot needs repair.')
    const value = LocalInferenceTerminationSchema.parse(slot.termination)
    this.assertSource(value.inferenceSource)
    const receiptName = `termination-${slot.owner}.json`
    const existing = await this.read(receiptName)
    // A crash after publishing a receipt but before unlinking its slot must
    // preserve that receipt; dead transport alone cannot overwrite its outcome.
    if (existing !== null && JSON.stringify({ ...LocalInferenceTerminationSchema.parse(existing), confirmed: false })
      !== JSON.stringify({ ...value, confirmed: false })) {
      throw new Error('Cloud termination receipt conflicts with an earlier outcome.')
    }
    if (existing === null) {
      if ((await this.cloudTerminationNames()).length >= 1024) throw new Error('Cloud termination reconciliation is full.')
      await this.replace(receiptName, value)
    }
    await unlink(join(this.directory, name))
  }

  private async reconcileCloudSlots(): Promise<void> {
    for (let index = 0; index < 16; index++) {
      const name = `slot-${index}.json`
      const slot = await this.read(name)
      if (slot === null) continue
      if (!slotIsValid(slot)) throw new Error('Cloud slot metadata needs repair.')
      if (slot.termination && (slot.state === 'uncertain' || slot.state === 'confirmed'
        || slot.state === 'running' && !processIsAlive(slot.pid))) {
        // Dead transport is unknown, including when the provider may have completed.
        await this.queueCloudTermination(name, { ...slot,
          termination: { ...slot.termination, confirmed: slot.state === 'confirmed' } })
      }
    }
  }

  private async read(name: string, validate?: (value: unknown) => boolean): Promise<unknown | null> {
    const path = join(this.directory, name)
    try {
      await assertOwnerOnlyStatePath(path, 'file', this.security)
      const value: unknown = JSON.parse(await readFile(path, 'utf8'))
      if (validate && !validate(value)) throw new Error(`Local inference ${name} metadata needs repair.`)
      return value
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
  }

  private async replace(name: string, value: unknown): Promise<void> {
    const path = join(this.directory, name)
    const temporary = `${path}.${randomUUID()}.new`
    const file = await open(temporary, 'wx', 0o600)
    try { await file.writeFile(`${JSON.stringify(value)}\n`); await file.sync() }
    finally { await file.close() }
    try {
      await secureOwnerOnlyStateFile(temporary, this.security)
      await rename(temporary, path)
    } finally { await unlink(temporary).catch(() => undefined) }
  }

  private async mutate<T>(fn: () => Promise<T>): Promise<T> {
    const path = join(this.directory, 'mutation.lock')
    for (let attempt = 0; attempt < 100; attempt += 1) {
      let file
      try { file = await open(path, 'wx', 0o600) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        await this.recoverMutationLock(path)
        await delay(10)
        continue
      }
      try {
        await file.writeFile(String(process.pid)); await file.sync()
        await assertOwnerOnlyStatePath(path, 'file', this.security)
        const owned = await lstat(path)
        try { return await fn() }
        finally {
          const current = await lstat(path)
          if (current.ino === owned.ino) await unlink(path)
        }
      } finally { await file.close() }
    }
    // Never reclaim a lock by age. An interrupted mutation is an explicit
    // repair condition; silently deleting it could race a suspended process.
    throw new Error('Local inference coordinator is busy or needs repair.')
  }

  private async recoverMutationLock(path: string): Promise<void> {
    const recoveryPath = join(this.directory, 'mutation-recovery.lock')
    let recovery
    try { recovery = await open(recoveryPath, 'wx', 0o600) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return; throw error }
    try {
      const metadata = await lstat(path)
      await assertOwnerOnlyStatePath(path, 'file', this.security)
      const pid = (await readFile(path, 'utf8')).trim()
      if (!/^[1-9][0-9]{0,9}$/.test(pid) || processIsAlive(Number(pid))) return
      if ((await lstat(path)).ino === metadata.ino) await unlink(path)
    } catch (error) {
      // The current owner can finish between any two reads while this separate
      // recovery guard is held. Absence means the next normal acquire may try.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    } finally { await recovery.close(); await unlink(recoveryPath) }
  }
}
