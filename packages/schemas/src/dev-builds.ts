import { z } from 'zod'

import { DevBuildId, DevBuildRevision, DevBuildVerdict } from './build-revision.js'

export { DevBuildId }
export const BUILD_EVIDENCE_HEADER = 'x-nessie-build-evidence'
const stamp = z.number().int().nonnegative()
const number = z.number().finite().nonnegative()
const resources = z.object({ cpu: number, memory: number }).strict()
const externalResources = z.object({ cpu: number, memory: number, disk: number.optional() }).strict()
const step = z.object({
  name: z.string().max(80), status: z.enum(['pending', 'running', 'ready', 'succeeded', 'failed', 'timed_out', 'skipped', 'stopped']),
  start: stamp.nullable(), end: stamp.nullable(),
}).strict()

export const BuildStopProof = z.object({ observedAt: stamp, proof: z.string().min(1).max(180) }).strict()
export const DevBuildStopInput = BuildStopProof.extend({ confirmed: z.literal(true) })
export const DevBuildStopResult = z.object({ result: z.enum(['requested', 'detached', 'stopped', 'changed', 'unconfirmed']) }).strict()

export const DevBuildSchema = z.object({
  id: DevBuildId, name: z.string().max(80), project: z.string().max(120), projectId: z.string().uuid(),
  machineId: z.string().nullable(), sessionId: z.string().regex(/^ses_[a-f0-9]{32}$/).nullable(),
  attempt: z.object({ id: z.string().regex(/^att_[a-f0-9]{32}$/), generation: stamp }).strict().nullable(),
  outcome: z.enum(['succeeded', 'failed', 'cancelled', 'timed_out', 'resource_exhausted', 'infra_interrupted', 'rejected']).nullable(),
  currentStep: stamp.nullable(), stepCount: stamp, stepOffset: stamp, reviewable: z.boolean(),
  phase: z.enum(['capturing', 'queued', 'offered', 'preparing', 'executing', 'collecting', 'cleaning', 'finished', 'quarantined']),
  sign: z.enum(['waiting', 'blocked', 'running', 'quiet', 'idle', 'unknown', 'over', 'silent', 'stopping', 'stopped', 'finished', 'cleanup']),
  createdAt: stamp, startedAt: stamp.nullable(), exitedAt: stamp.nullable(), releasedAt: stamp.nullable(),
  observedAt: stamp, reportedAt: stamp.nullable(), lastStepChangeAt: stamp.nullable(),
  reserved: resources, cpu: number.nullable(), cpuMs: number.nullable(), memory: number.nullable(),
  processes: number.nullable(),
  history: z.array(z.object({ at: stamp, cpu: number, memory: number }).strict()).max(32),
  quietSeconds: stamp.nullable(), quiet: z.boolean(), uncertain: z.boolean(),
  requested: z.boolean(), released: z.boolean(),
  cleanup: z.enum(['not_started', 'requested', 'worker_acknowledged', 'processes_stopped', 'cleanup_complete', 'released', 'quarantined']),
  steps: z.array(step).max(32), reasons: z.array(z.object({
    kind: z.enum(['capacity', 'platform', 'size', 'placement', 'dependency', 'paused', 'reserved', 'other']), permanent: z.boolean(),
  }).strict()),
  stop: BuildStopProof.nullable(), subscription: z.boolean(),
  revision: DevBuildRevision.optional(), revisions: z.array(DevBuildRevision).max(32).optional(),
}).strict()

const baselineReserve = z.object({
  cpuPercent: z.number().int().min(0).max(100),
  memoryPercent: z.number().int().min(0).max(100),
  memoryMinBytes: stamp,
}).strict()

const externalReservationShare = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('whole') }).strict(),
  z.object({
    kind: z.literal('percent'),
    cpuPercent: z.number().int().min(0).max(100),
    memoryPercent: z.number().int().min(0).max(100),
    disk: number.optional(),
  }).strict(),
  z.object({ kind: z.literal('resources'), cpu: number, memory: number, disk: number.optional() }).strict(),
])

export const WorkerExternalReservationSchema = z.object({
  id: z.string().regex(/^rsv_[0-9a-f]{32}$/),
  share: externalReservationShare,
  exclusive: z.boolean(),
  reserved: externalResources,
  owner: z.string().max(80),
  reason: z.string().max(120),
  createdAt: stamp,
  expiresAt: stamp.nullable(),
}).strict()

export const BuildWorkerSchema = z.object({
  id: z.string(), executorId: z.string().nullable(), label: z.string(), reportedAt: stamp.nullable(),
  visibleBuilds: stamp.nullable(),
  state: z.enum(['unchecked', 'absent', 'unjoined', 'stopped', 'unknown', 'silent', 'offline', 'paused', 'draining', 'reserved', 'limited', 'ready']),
  enrollment: z.enum(['unchecked', 'installed', 'enrolled', 'stale', 'offline']).optional(),
  ceiling: resources.nullable(), reserved: resources.nullable(), free: resources.nullable(), advisory: z.boolean(),
  baselineReserve: baselineReserve.optional(),
  externalExclusive: z.boolean().optional(),
  externalReserved: externalResources.optional(),
  externalReservations: z.array(WorkerExternalReservationSchema).max(16).optional(),
}).strict()
export const DevBuildReportSchema = z.object({
  status: z.enum(['unconfigured', 'restricted', 'unavailable', 'live', 'partial']),
  coverage: z.object({
    taskId: z.string().uuid(), head: z.string().regex(/^[a-f0-9]{40}$/).nullable(),
    status: DevBuildVerdict.exclude(['historical']),
  }).strict().optional(),
  setupNeed: z.enum(['team', 'dev', 'buildGrant', 'computer', 'project', 'projectMapping', 'controller']).optional(),
  observedAt: stamp, workers: z.array(BuildWorkerSchema), jobs: z.array(DevBuildSchema),
}).strict()

export type DevBuild = z.infer<typeof DevBuildSchema>
export type BuildWorker = z.infer<typeof BuildWorkerSchema>
export type WorkerExternalReservation = z.infer<typeof WorkerExternalReservationSchema>
export type DevBuildReport = z.infer<typeof DevBuildReportSchema>
export type DevBuildStop = z.infer<typeof DevBuildStopInput>
