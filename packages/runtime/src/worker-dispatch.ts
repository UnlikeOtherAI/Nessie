import { createHash } from 'node:crypto'

import { createAuthControlAdmitter, getDispatchControl, getPrismaClient, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

import { freshTeamAuthority, withoutTeamAuthority } from './team-authority-context.js'
import { runOriginalControlTickAction } from './worker-control-purpose.js'
import {
  createClaimLifetime, createDispatchQueueOperations, installDispatchQueue, type ClaimLifetime,
} from './worker-dispatch-state.js'
import { BootSchema, bootAdmitter, newSecret, type PrivateBoot } from './worker-boot-authority.js'
import type {
  RunnerCapacity, WorkerDispatchOptions, WorkerDispatchRuntime, WorkerSweepTarget,
} from './worker-dispatch-contract.js'
import { resolveAdmittedSweepTargetKey } from './worker-dispatch-target.js'
import { withOriginalSweep } from './worker-sweep-authority.js'

const SweepRowSchema = z.object({ id: z.string().uuid(), organizationId: z.string().uuid(), teamId: z.string().uuid(),
  revision: z.string().min(1).max(200), receiptId: z.string().uuid(), sourceVariant: z.string().min(1).max(200),
  fence: z.string().regex(/^[0-9a-f]{64}$/), nonce: z.string().regex(/^[0-9a-f]{64}$/),
  workerBootId: z.string().uuid() }).strict()
const CapacitySchema = z.array(z.object({ id: z.string().uuid(), provider: z.enum(['docker', 'gcloud']),
  available: z.boolean(), modes: z.array(z.string().min(1).max(100)).max(32), workerBootId: z.string().uuid(),
  local: z.boolean() }).strict()).max(100)
const SWEEP_TTL_SECONDS = 120
const BOOT_HEARTBEAT_MS = 20_000
const CLOSE_GRACE_MS = 60_000

/** Registers one private deployment boot. Neither its token nor a tuple-based signer escapes. */
export const createWorkerDispatchRuntime = async (options: WorkerDispatchOptions): Promise<WorkerDispatchRuntime> => {
  if (!z.string().uuid().safeParse(options.workerInstanceId).success || typeof options.authorizeClaim !== 'function') {
    throw new TeamScopeError('A fixed worker identity and original-proof verifier are required.')
  }
  const audience = process.env.NESSIE_SCOPE_AUDIENCE
  if (!audience || !process.env.NESSIE_SCOPE_SIGNING_KEY_FILE || !process.env.DISPATCH_CONTROL_DATABASE_URL) {
    throw new TeamScopeError('The separated deployment authority is not configured.')
  }
  const token = newSecret()
  const startup = Symbol('deployment-worker-start')
  const deployments = createAuthControlAdmitter({ verify: async (proof) => {
    if (proof !== startup) throw new TeamScopeError('Deployment startup authority is private.')
    return { kind: 'deployment_service', issuerId: 'nessie.deployment.service.v1',
      evidenceDigest: createHash('sha256').update(audience).digest('hex'), expiresAt: Date.now() + 30_000 }
  } })
  const broker = getDispatchControl()
  const registered = BootSchema.parse(await withoutTeamAuthority(async () => broker.registerWorkerBoot(
    await deployments.admit(startup), { workerInstanceId: options.workerInstanceId, token })))
  const boot: PrivateBoot = { ...registered, token, instanceId: options.workerInstanceId, retired: false }
  const admit = bootAdmitter(boot)
  const bootInput = () => ({ workerBootId: boot.id, workerBootToken: boot.token })
  const cap = () => admit.admit(null)
  const lifetimes = new Set<ClaimLifetime>()
  const sweeps = new Map<ClaimLifetime, Promise<void>>()
  const track = (lifetime: ClaimLifetime): (() => void) => {
    lifetimes.add(lifetime)
    return () => { lifetimes.delete(lifetime) }
  }
  const queue = createDispatchQueueOperations(boot, options.authorizeClaim, track)
  let heartbeatBusy = false
  let closing: Promise<void> | undefined
  const heartbeat = withoutTeamAuthority(() => setInterval(() => {
    if (boot.retired || heartbeatBusy) return
    heartbeatBusy = true
    void withoutTeamAuthority(async () => {
      const refreshed = BootSchema.parse(await broker.heartbeatWorkerBoot(await cap(), bootInput()))
      if (refreshed.id !== boot.id || refreshed.generation !== boot.generation) throw new TeamScopeError()
      boot.expiresAt = refreshed.expiresAt
    }).catch(() => { boot.retired = true; for (const lifetime of lifetimes) lifetime.retire() })
      .finally(() => { heartbeatBusy = false })
  }, BOOT_HEARTBEAT_MS))
  heartbeat.unref()

  const runSweepPage = async (
    kind: string, handler: Parameters<WorkerDispatchRuntime['runTeamSweep']>[1], replay = false,
  ): Promise<void> => {
    if (boot.retired) return
    const rows = z.array(SweepRowSchema).max(100).parse(replay
      ? await runOriginalControlTickAction(runtime, 'realtime_replay_prune', (original, proof) =>
        broker.claimReplayExpiryBatch(original, { ...proof }))
      : await withoutTeamAuthority(async () =>
        broker.claimSweepPage(await cap(), { ...bootInput(), kind, ttlSeconds: SWEEP_TTL_SECONDS })))
    for (const row of rows) {
      if (boot.retired) break
      const target: WorkerSweepTarget = Object.freeze({ id: row.id, organizationId: row.organizationId,
        teamId: row.teamId, revision: row.revision, receiptId: row.receiptId, sourceVariant: row.sourceVariant })
      let forget = (): void => undefined
      const lifetime = createClaimLifetime({ kind: 'sweep', receiptId: row.receiptId, fence: row.fence,
        nonce: row.nonce, workerBootId: boot.id, workerBootToken: boot.token },
      options.authorizeClaim, boot, () => forget())
      forget = track(lifetime)
      let lost = false
      let renewalBusy = false
      const renewal = withoutTeamAuthority(() => setInterval(() => {
        if (renewalBusy || lost || boot.retired) return
        renewalBusy = true
        void withoutTeamAuthority(async () => {
          const fresh = await options.authorizeClaim(lifetime.proof)
          const renewed = await broker.renewSweepClaim(fresh.control,
            { ...lifetime.proof, ttlSeconds: SWEEP_TTL_SECONDS })
          if (renewed !== true) {
            throw new TeamScopeError('The original sweep receipt expired.')
          }
        }).catch(() => { lost = true; lifetime.retire() }).finally(() => { renewalBusy = false })
      }, SWEEP_TTL_SECONDS * 1_000 / 3))
      renewal.unref()
      const work = withoutTeamAuthority(async () => {
        try {
          await lifetime.runWithFreshClaimAuthority(async () => {
            const key = await resolveAdmittedSweepTargetKey(kind, row.receiptId)
            const scopedTarget = Object.freeze({ ...target, id: key })
            const authority = Object.freeze({ runWithFreshClaimAuthority: lifetime.runWithFreshClaimAuthority })
            await withOriginalSweep(runtime, kind, lifetime, () => handler(scopedTarget, authority))
          })
        }
        finally {
          clearInterval(renewal)
          await withoutTeamAuthority(async () => broker.settleSweepClaim(await cap(), { ...lifetime.proof }))
            .catch(() => undefined)
          lifetime.retire(); lifetimes.delete(lifetime); sweeps.delete(lifetime)
        }
      })
      sweeps.set(lifetime, work)
      await work
    }
  }

  const runtime: WorkerDispatchRuntime = Object.freeze<WorkerDispatchRuntime>({
    runTeamSweep: (kind, handler): Promise<void> => kind === 'realtime_replay_prune'
      ? runtime.runControlTick(kind, () => runSweepPage(kind, handler, true))
      : runSweepPage(kind, handler),
    runControlTick: async (kind, handler) => {
      const claim = await withoutTeamAuthority(() => queue.claimTick(kind))
      if (!claim) return
      let renewing = false
      const renewal = withoutTeamAuthority(() => setInterval(() => {
        if (renewing || boot.retired) return
        renewing = true
        void queue.renewTick(claim).finally(() => { renewing = false })
      }, 20_000))
      renewal.unref()
      try { await queue.runTick(claim, handler) }
      finally { clearInterval(renewal); await queue.settleTick(claim) }
    },
    registerOwnRunner: async (input) => {
      await runOriginalControlTickAction(runtime, 'runner_registration',
        (original, proof) => broker.registerOwnRunner(original, { ...proof, ...input }))
    },
    heartbeatOwnRunner: async () => {
      await runOriginalControlTickAction(runtime, 'runner_registration',
        (original, proof) => broker.heartbeatOwnRunner(original, { ...proof }))
    },
    expireStaleRunner: async () => {
      await runOriginalControlTickAction(runtime, 'stale_runner_reap',
        (original, proof) => broker.expireStaleRunner(original, { ...proof }))
    },
    listCapacityForAdmittedExecution: async (input): Promise<readonly RunnerCapacity[]> => {
      const fresh = await freshTeamAuthority()
      const source = await getPrismaClient().$queryRaw<{ purpose: string }[]>`
        SELECT security.issue_execution_capacity_purpose(${JSON.stringify(input)}::jsonb) AS purpose
      `
      const purposeId = z.string().uuid().parse(source[0]?.purpose)
      const result = CapacitySchema.parse(await broker.listCapacityForAdmittedExecution(fresh.control,
        { ...input, ...bootInput(), purposeId }))
      await freshTeamAuthority()
      return Object.freeze(result)
    },
    close: () => {
      if (closing) return closing
      clearInterval(heartbeat)
      const wasRetired = boot.retired
      const admitted = wasRetired ? undefined : cap()
      boot.retired = true
      for (const lifetime of lifetimes) lifetime.retire()
      closing = withoutTeamAuthority(async () => {
        let deadline: ReturnType<typeof setTimeout> | undefined
        try {
          if (admitted) await broker.revokeWorkerBoot(await admitted, bootInput())
        } finally {
          try {
            await Promise.race([Promise.allSettled([...sweeps.values()]),
              new Promise<void>((resolve) => { deadline = setTimeout(resolve, CLOSE_GRACE_MS) })])
          } finally { if (deadline) clearTimeout(deadline); lifetimes.clear() }
        }
      })
      return closing
    },
  })
  installDispatchQueue(runtime, queue)
  return runtime
}

export * from './worker-dispatch-contract.js'
