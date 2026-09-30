import { TeamScopeError } from '@nessie/db'
import { withoutTeamAuthority } from '@nessie/runtime'

import { withWorkerClaim, type FreshClaimAuthority } from '../authority/claim-context.js'

export type WorkerSweepTarget = Readonly<{
  id: string
  organizationId: string
  teamId: string
  revision: string
  receiptId: string
  sourceVariant: string
}>

export type WorkerCapacityDescriptor = Readonly<{
  id: string
  provider: 'docker' | 'gcloud'
  available: boolean
  modes: readonly string[]
  workerBootId: string
  local: boolean
}>

/** A typed facade over fixed broker verbs. It never exposes a connection or SQL callback. */
export interface WorkerDispatchRuntime {
  runTeamSweep(kind: string, handler: (target: WorkerSweepTarget, authority: FreshClaimAuthority) => Promise<void>):
    Promise<void>
  runControlTick(kind: string, handler: () => Promise<void>): Promise<void>
  registerOwnRunner(input: { provider: 'docker' | 'gcloud'; available: boolean; modes: readonly string[] }): Promise<void>
  heartbeatOwnRunner(): Promise<void>
  expireStaleRunner(): Promise<void>
  listCapacityForAdmittedExecution(input: { provider: 'docker' | 'gcloud'; instanceId?: string }):
    Promise<readonly WorkerCapacityDescriptor[]>
  close(): Promise<void>
}

export type TeamSweep = Readonly<{
  kind: string
  intervalMs: number
  enabled?: boolean
  continueTarget(target: WorkerSweepTarget): Promise<void>
}>

export type ControlSweep = Readonly<{
  kind: string
  intervalMs: number
  enabled?: boolean
  run(): Promise<void>
}>

/** The same fixed continuation serves a local cadence and its compiled queue tick. */
export const runClaimedTeamSweep = (runtime: WorkerDispatchRuntime, spec: TeamSweep): Promise<void> =>
  withoutTeamAuthority(() => runtime.runTeamSweep(spec.kind, (target, authority) =>
    withWorkerClaim(authority, () => authority.runWithFreshClaimAuthority(() => spec.continueTarget(target)))))

/** No interval inherits an HTTP/request admission; each current target supplies its own proof. */
export const startClaimedTeamSweeps = (
  runtime: WorkerDispatchRuntime, specs: readonly TeamSweep[], signal: AbortSignal,
): (() => void) => {
  const kinds = new Set<string>()
  const timers: ReturnType<typeof setInterval>[] = []
  for (const spec of specs) {
    if (kinds.has(spec.kind)) throw new TeamScopeError('A worker sweep kind was registered twice.')
    kinds.add(spec.kind)
    if (spec.enabled === false) continue
    if (!Number.isFinite(spec.intervalMs) || spec.intervalMs < 1_000) throw new TeamScopeError('Invalid sweep cadence.')
    let busy = false
    const timer = withoutTeamAuthority(() => setInterval(() => {
      if (busy || signal.aborted) return
      busy = true
      void runClaimedTeamSweep(runtime, spec)
        .catch(() => console.error(`[worker.sweep] ${spec.kind} failed`))
        .finally(() => { busy = false })
    }, spec.intervalMs))
    timer.unref()
    timers.push(timer)
  }
  const stop = (): void => { for (const timer of timers) clearInterval(timer) }
  signal.addEventListener('abort', stop, { once: true })
  return stop
}

export const startClaimedControlSweeps = (
  runtime: WorkerDispatchRuntime, specs: readonly ControlSweep[], signal: AbortSignal,
): (() => void) => {
  const timers: ReturnType<typeof setInterval>[] = []
  const kinds = new Set<string>()
  for (const spec of specs) {
    if (kinds.has(spec.kind)) throw new TeamScopeError('A worker control kind was registered twice.')
    kinds.add(spec.kind)
    if (spec.enabled === false) continue
    if (!Number.isFinite(spec.intervalMs) || spec.intervalMs < 1_000) throw new TeamScopeError('Invalid control cadence.')
    let busy = false
    const timer = withoutTeamAuthority(() => setInterval(() => {
      if (busy || signal.aborted) return
      busy = true
      void withoutTeamAuthority(() => runtime.runControlTick(spec.kind, spec.run))
        .catch(() => console.error(`[worker.control] ${spec.kind} failed`))
        .finally(() => { busy = false })
    }, spec.intervalMs))
    timer.unref()
    timers.push(timer)
  }
  const stop = (): void => { for (const timer of timers) clearInterval(timer) }
  signal.addEventListener('abort', stop, { once: true })
  return stop
}
