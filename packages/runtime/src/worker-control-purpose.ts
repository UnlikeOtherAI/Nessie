import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'

import { createAuthControlAdmitter, getAuthControl, getDispatchControl, TeamScopeError,
  type AdmittedAuthControl } from '@nessie/db'
import { compiledApiRateLimit, loadConfig, parseApiRequestRateLimitHit, parseApiRequestRateLimitWindows,
  type ApiRequestRateLimitCounter } from '@nessie/config'
import { z } from 'zod'

import { bootAdmitter, type PrivateBoot } from './worker-boot-authority.js'
import { runWorkerControlPurposeActions } from './worker-control-purpose-actions.js'
import { withoutTeamAuthority } from './team-authority-context.js'
import { TeamAuthorityRecordSchema } from './team-admission.js'
import type { WorkerDispatchRuntime } from './worker-dispatch-contract.js'
import type { LocalBootstrapControl, LocalBootstrapState, LocalBootstrapOwnerInput } from './local-bootstrap-contract.js'

const hex = z.string().regex(/^[0-9a-f]{64}$/)
const TickSchema = z.object({ receiptId: z.string().uuid(), fence: hex, nonce: hex,
  workerBootId: z.string().uuid(), tickKind: z.string().min(1).max(200) }).strict()
export type TickClaim = Readonly<z.infer<typeof TickSchema>>
export type FixedWorkerControlPurpose = 'membershipDomainRevalidate' | 'membershipReconciliationResume'
  | 'deepSignalKeySeparation' | 'coreCodeDescriptorSeed' | 'registrySync'
export type WorkerControlTickProof = Readonly<TickClaim & { workerBootToken: string }>
type TickLifetime = { active: boolean; signal?: AbortSignal }
type TickFrame = { runtime: WorkerDispatchRuntime; claim: TickClaim; lifetime: TickLifetime;
  boot: PrivateBoot; validate: (claim: TickClaim) => Promise<boolean> }
const originalTick = new AsyncLocalStorage<TickFrame>()
const registeredRuntimes = new WeakMap<WorkerDispatchRuntime, PrivateBoot>()
const fixedTickKinds: Readonly<Record<FixedWorkerControlPurpose, string>> = Object.freeze({
  membershipDomainRevalidate: 'membership_domain_revalidate',
  membershipReconciliationResume: 'membership_reconciliation_resume',
  deepSignalKeySeparation: 'deepsignal_key_separation',
  coreCodeDescriptorSeed: 'core_code_descriptor_seed',
  registrySync: 'registry_sync',
})
export type WorkerControlServices = Readonly<Record<FixedWorkerControlPurpose, () => Promise<void>>>

/** Package-internal construction check; a copied interface never becomes a deployment runtime. */
export const assertGenuineControlRuntime = (runtime: WorkerDispatchRuntime): void => {
  const boot = runtime && registeredRuntimes.get(runtime)
  if (!boot || boot.retired || boot.expiresAt <= Date.now()) throw new TeamScopeError('The original worker boot has retired.')
}

const configuredLocalBootstrap = (): boolean => process.env.NESSIE_MODE === 'local'
  && !['UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET']
    .some((key) => Boolean(process.env[key]))
  && !loadConfig().auth.providers.some((provider) => provider.enabled && provider.type !== 'local-bootstrap')

/** Only this original registered BOOT can mint its hash-only setup challenge. */
export const createLocalBootstrapControl = (runtime: WorkerDispatchRuntime): LocalBootstrapControl => {
  assertGenuineControlRuntime(runtime)
  const original = bootAdmitter(registeredRuntimes.get(runtime)!), broker = getAuthControl()
  let state: Readonly<{ token: string; expiresAt: number }> | null = null
  let pending: Promise<LocalBootstrapState | null> | undefined
  const resolve = async (): Promise<LocalBootstrapState | null> => {
    assertGenuineControlRuntime(runtime)
    if (!configuredLocalBootstrap()) return null
    const token = state && state.expiresAt > Date.now() ? state.token : randomUUID()
    const result = z.discriminatedUnion('available', [z.object({ available: z.literal(false) }).strict(),
      z.object({ available: z.literal(true), expiresAt: z.number().int().positive() }).strict(),
    ]).parse(await withoutTeamAuthority(async () => broker.beginPurposeCapability(await original.admit(null), {
      purpose: 'prepare_local_bootstrap', tokenHash: createHash('sha256').update(token).digest('hex'),
    })))
    assertGenuineControlRuntime(runtime)
    if (!configuredLocalBootstrap()) throw new TeamScopeError('The original local installation configuration changed.')
    state = result.available ? Object.freeze({ token, expiresAt: result.expiresAt }) : null
    if (state && (state.expiresAt <= Date.now() || state.expiresAt > Date.now() + 900_000)) {
      throw new TeamScopeError('The original local setup deadline changed.')
    }
    return state ? Object.freeze({ token: state.token, expiresAt: new Date(state.expiresAt) }) : null
  }
  const assertLocal = (): void => {
    assertGenuineControlRuntime(runtime)
    if (!configuredLocalBootstrap()) throw new TeamScopeError('The original local installation configuration changed.')
  }
  const consume = async (input: LocalBootstrapOwnerInput) => {
    assertLocal()
    const captured = Object.freeze(z.object({ token: z.string().uuid(), email: z.string().email().max(320),
      displayName: z.string().min(1).max(200), passwordHash: z.string().regex(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/),
      userAgent: z.string().max(512),
    }).strict().parse(input))
    const tokenHash = createHash('sha256').update(captured.token).digest('hex')
    const source = createAuthControlAdmitter({ verify: async (proof) => {
      if (proof !== captured) throw new TeamScopeError()
      assertLocal()
      // The broker independently locks the challenge's original issuing BOOT.
      // A receiver's own BOOT never replaces that stored source.
      return { kind: 'local_install', issuerId: 'nessie.local.bootstrap.v1', evidenceDigest: tokenHash,
        expiresAt: Date.now() + 30_000 }
    } })
    const result = TeamAuthorityRecordSchema.parse(await withoutTeamAuthority(async () =>
      broker.bootstrapLocalInstall(await source.admit(captured), { tokenHash,
        email: captured.email, displayName: captured.displayName, passwordHash: captured.passwordHash,
        userAgent: captured.userAgent })))
    assertLocal()
    if (result.authorityKind !== 'human_session' || result.authorityFence !== '0'
      || result.subjectVersion !== '0' || result.evidenceDigest !== tokenHash || result.uoaSubject !== null
      || result.externalOrganizationId !== null || result.externalTeamId !== null
      || result.localOrganizationRole !== 'owner' || result.localTeamRole !== 'admin') throw new TeamScopeError()
    state = null
    return Object.freeze(result)
  }
  return Object.freeze({ resolveState: () => pending ??= resolve().finally(() => { pending = undefined }),
    isOperationalReady: async () => {
      assertGenuineControlRuntime(runtime)
      const result = z.object({ ready: z.boolean() }).strict().parse(await withoutTeamAuthority(async () =>
        broker.beginPurposeCapability(await original.admit(null), { purpose: 'operational_installation_state' })))
      assertGenuineControlRuntime(runtime)
      return result.ready
    },
    readPhase: async () => {
      assertLocal()
      const result = z.object({ phase: z.enum(['setup', 'installed', 'unprepared', 'invalidated']) }).strict()
        .parse(await withoutTeamAuthority(async () => broker.beginPurposeCapability(await original.admit(null),
          { purpose: 'local_installation_phase' })))
      assertLocal()
      return result.phase
    }, consume })
}

/** Only fixed request counters escape; the original private BOOT and its signer do not. */
export const createApiRequestRateLimitCounter = (runtime: WorkerDispatchRuntime): ApiRequestRateLimitCounter => {
  assertGenuineControlRuntime(runtime)
  const boot = registeredRuntimes.get(runtime)!
  const original = bootAdmitter(boot), broker = getAuthControl()
  const counter: ApiRequestRateLimitCounter = Object.assign(async (
    input: Parameters<ApiRequestRateLimitCounter>[0],
  ) => {
    assertGenuineControlRuntime(runtime)
    if (!input || Object.keys(input).length !== 2 || !Object.hasOwn(input, 'bucket')
      || !Object.hasOwn(input, 'keyHash') || typeof input.keyHash !== 'string'
      || !/^[0-9a-f]{64}$/.test(input.keyHash)) {
      throw new TeamScopeError('A compiled request counter input is required.')
    }
    const captured = Object.freeze({ bucket: compiledApiRateLimit(input.bucket).bucket, keyHash: input.keyHash })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const value = await withoutTeamAuthority(async () =>
          broker.countRequestRateLimit(await original.admit(null), captured))
        assertGenuineControlRuntime(runtime)
        return parseApiRequestRateLimitHit(captured.bucket, value)
      } catch (error) {
        assertGenuineControlRuntime(runtime)
        // A database-window boundary retries only this same original BOOT.
        if (attempt !== 0 || !error || typeof error !== 'object' || !('code' in error)
          || error.code !== '40001') throw error
      }
    }
    throw new TeamScopeError('The original request counter did not complete.')
  }, { readWindows: async () => {
    assertGenuineControlRuntime(runtime)
    const value = await withoutTeamAuthority(async () =>
      broker.readRequestRateLimitWindows(await original.admit(null), {}))
    assertGenuineControlRuntime(runtime)
    return parseApiRequestRateLimitWindows(value)
  } })
  return Object.freeze(counter)
}

/** Internal only: fixed callers consume the original proof; neither callback nor proof is publicly indexed. */
export const runOriginalControlTickAction = async <T>(
  runtime: WorkerDispatchRuntime, expectedKind: string,
  action: (cap: AdmittedAuthControl, proof: WorkerControlTickProof) => Promise<T>,
): Promise<T> => {
  assertGenuineControlRuntime(runtime)
  const frame = originalTick.getStore()
  if (!frame || frame.runtime !== runtime || frame.claim.tickKind !== expectedKind
    || !frame.lifetime.active || frame.lifetime.signal?.aborted || !await frame.validate(frame.claim)) {
    throw new TeamScopeError('The original control purpose has retired.')
  }
  const cap = await bootAdmitter(frame.boot).admit(null)
  const proof = Object.freeze({ ...frame.claim, workerBootToken: frame.boot.token })
  const result = await withoutTeamAuthority(() => action(cap, proof))
  if (!frame.lifetime.active || frame.lifetime.signal?.aborted || !await frame.validate(frame.claim)) {
    throw new TeamScopeError('The original control purpose has retired.')
  }
  return result
}

/** Fixed deployment work cannot receive caller-selected principals, labels, tuples or a signer. */
export const runFixedWorkerControlPurpose = async (
  runtime: WorkerDispatchRuntime, purpose: FixedWorkerControlPurpose,
): Promise<void> => {
  if (!Object.hasOwn(fixedTickKinds, purpose)) throw new TeamScopeError('A compiled control purpose is required.')
  const kind = fixedTickKinds[purpose]
  await runOriginalControlTickAction(runtime, kind, (cap, proof) => runWorkerControlPurposeActions(
    cap, proof, purpose, () => runOriginalControlTickAction(runtime, kind, async (current) => current),
  ))
}

/** Construction accepts only the original deployment runtime; every closure still needs its own live tick. */
export const createWorkerControlServices = (runtime: WorkerDispatchRuntime): WorkerControlServices => {
  assertGenuineControlRuntime(runtime)
  return Object.freeze({
    membershipDomainRevalidate: () => runFixedWorkerControlPurpose(runtime, 'membershipDomainRevalidate'),
    membershipReconciliationResume: () => runFixedWorkerControlPurpose(runtime, 'membershipReconciliationResume'),
    deepSignalKeySeparation: () => runFixedWorkerControlPurpose(runtime, 'deepSignalKeySeparation'),
    coreCodeDescriptorSeed: () => runFixedWorkerControlPurpose(runtime, 'coreCodeDescriptorSeed'),
    registrySync: () => runFixedWorkerControlPurpose(runtime, 'registrySync'),
  })
}

/** Internal registration: genuine dispatch alone can install a boot and its original claimed ticks. */
export const createControlTickOperations = (boot: PrivateBoot) => {
  const broker = getDispatchControl()
  const admit = bootAdmitter(boot)
  const claims = new WeakMap<TickClaim, TickLifetime>()
  let runtime: WorkerDispatchRuntime | undefined
  const cap = () => admit.admit(null)
  const input = (claim: TickClaim): WorkerControlTickProof => ({ ...claim, workerBootToken: boot.token })
  const known = (claim: TickClaim): TickLifetime | undefined => {
    const lifetime = claims.get(claim)
    return lifetime?.active && !boot.retired && boot.expiresAt > Date.now() ? lifetime : undefined
  }
  const retire = (claim: TickClaim): void => {
    const lifetime = claims.get(claim)
    if (lifetime) lifetime.active = false
    claims.delete(claim)
  }
  const validateTick = async (claim: TickClaim): Promise<boolean> => {
    if (!known(claim)) return false
    try {
      const live = await withoutTeamAuthority(async () =>
        broker.validateControlTick(await cap(), input(claim))) === true
      if (!live || !known(claim)) { retire(claim); return false }
      return true
    } catch { retire(claim); return false }
  }
  return Object.freeze({
    bindRuntime: (value: WorkerDispatchRuntime): void => {
      if (runtime) throw new TeamScopeError('The original control runtime is already installed.')
      runtime = value
      registeredRuntimes.set(value, boot)
    },
    claimTick: async (kind: string): Promise<TickClaim | null> => {
      if (boot.retired) return null
      const value = await withoutTeamAuthority(async () => broker.claimControlTick(await cap(), {
        workerBootId: boot.id, workerBootToken: boot.token, kind,
      }))
      if (value === null || boot.retired) return null
      const claim = Object.freeze(TickSchema.parse(value))
      if (claim.workerBootId !== boot.id || claim.tickKind !== kind) throw new TeamScopeError()
      claims.set(claim, { active: true })
      return claim
    },
    validateTick,
    renewTick: async (claim: TickClaim): Promise<boolean> => {
      const lifetime = known(claim)
      if (!lifetime || lifetime.signal?.aborted) return false
      try {
        const live = await withoutTeamAuthority(async () =>
          broker.renewControlTick(await cap(), input(claim))) === true
        if (!live || !known(claim)) { retire(claim); return false }
        return true
      } catch { retire(claim); return false }
    },
    settleTick: async (claim: TickClaim): Promise<boolean> => {
      if (!known(claim)) return false
      try {
        return await withoutTeamAuthority(async () => broker.settleControlTick(await cap(), input(claim))) === true
      } catch { return false }
      finally { retire(claim) }
    },
    runTick: async <T>(claim: TickClaim, body: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
      const lifetime = known(claim)
      if (!runtime || !lifetime || signal?.aborted || !await validateTick(claim)) {
        throw new TeamScopeError('The original control tick has retired.')
      }
      lifetime.signal = signal
      const frame: TickFrame = { runtime, claim, lifetime, boot, validate: validateTick }
      return withoutTeamAuthority(() => originalTick.run(frame, async () => {
        const result = await body()
        if (signal?.aborted || !await validateTick(claim)) {
          throw new TeamScopeError('The original control tick has retired.')
        }
        return result
      }))
    },
  })
}
