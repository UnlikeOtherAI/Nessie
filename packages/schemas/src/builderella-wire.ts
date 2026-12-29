import { z } from 'zod'
import { DevBuildId, DevBuildSchema } from './dev-builds.js'
import { BellaRevisionBinding, BellaTrustedCheck } from './build-revision.js'

// Input only. Strip everything outside this allow-list before projecting any data.
const id = (prefix: string) => z.string().regex(new RegExp('^' + prefix + '_[0-9a-f]{32}$'))
const stamp = z.number().int().nonnegative().safe()
const vector = z.object({ cpu_milli: stamp, memory_bytes: stamp })
const externalVector = z.object({ cpu_milli: stamp, memory_bytes: stamp, disk_bytes: stamp.default(0) })
const reservationShare = z.union([
  z.object({ kind: z.literal('whole') }),
  z.object({ kind: z.literal('percent'), cpu_percent: stamp.default(0), memory_percent: stamp.default(0), disk_bytes: stamp.default(0) }),
  z.object({ kind: z.literal('resources'), cpu_milli: stamp.default(0), memory_bytes: stamp.default(0), disk_bytes: stamp.default(0) }),
  z.object({ kind: z.string() }),
])
const externalReservation = z.object({
  id: id('rsv'), owner_name: z.string().default(''), share: reservationShare,
  exclusive: z.boolean().default(false), resources: externalVector, reason: z.string().default(''),
  created_at: stamp, expires_at: stamp.nullish(),
})
const attempt = z.object({
  id: id('att'), machine_id: id('mch'), generation: stamp, uncertain: z.boolean(),
  reserved: vector, started_at: stamp.optional(), released_at: stamp.optional(), exited_at: stamp.optional(),
  steps: z.array(z.object({ name: z.string(), state: DevBuildSchema.shape.steps.element.shape.status,
    started_at: stamp.optional(), finished_at: stamp.optional() })).default([]),
  usage: z.object({ cpu_time_ms: stamp, memory_current_bytes: stamp, processes: stamp }).optional(),
})

export const BellaJob = z.object({
  id: DevBuildId, project_id: id('prj'), principal_id: id('prn'), snapshot_id: z.string(),
  session: z.object({ id: z.string() }).nullish(),
  recipe: z.string(), phase: DevBuildSchema.shape.phase, cleanup: DevBuildSchema.shape.cleanup,
  spec: z.record(z.string(), z.unknown()).optional(),
  created_at: stamp, updated_at: stamp.optional(), cancel_requested: z.boolean(), environment_id: z.string().optional(),
  outcome: z.object({ type: z.string() }).optional(), attempts: z.array(attempt),
  envelope: z.object({ initial: vector }),
  queue_reason: z.object({ code: z.string(), blockers: z.array(z.object({
    code: z.string(), permanent: z.boolean(),
  })).default([]) }).optional(),
})
export type BellaJob = z.infer<typeof BellaJob>
export const BellaFleet = z.object({
  fleet_id: id('flt'), controller_epoch: stamp, server_time: stamp, reconciling: z.boolean(),
  machines: z.array(z.object({
    id: id('mch'), connected: z.boolean(), lifecycle: z.string(), last_seen_at: stamp.optional(),
    flags: z.array(z.string()), local_control: z.object({ paused: z.boolean(), draining: z.boolean() }),
    managed_ceiling: vector, effective_budget: vector.optional(), reserved: vector,
    enforcement: z.object({ cpu: z.string(), memory: z.string() }),
    policy: z.object({
      foreground_cpu_percent: stamp,
      foreground_memory_percent: stamp,
      foreground_memory_min_bytes: stamp,
    }).optional(),
    external_reservations: z.array(externalReservation).optional(),
    external_reserved: externalVector.optional(),
    external_exclusive: z.boolean().optional(),
  })),
})
export type BellaFleet = z.infer<typeof BellaFleet>
export const BellaFindings = z.object({ findings: z.array(z.object({
  job_id: DevBuildId, attempt_id: id('att').nullish(), kind: z.string(), message: z.string().optional(),
}).transform(({ message, ...finding }) => {
  // Only these controller-generated durations are meaningful. Never forward the finding text.
  const measured = finding.kind === 'high_cpu' ? /^Measured (\d{1,10}) milli-CPUs against (\d{1,10}) reserved\.$/.exec(message ?? '') : null
  const pattern = finding.kind === 'quiet_attempt' ? /^No new child output or step transition observed for (\d{1,10})s\.$/
    : finding.kind === 'no_first_output'
      ? /^No child output received for (\d{1,10})s of observation after confirmed command start\.$/ : null
  const seconds = pattern?.exec(message ?? '')?.[1]
  return { ...finding, ...(measured ? { measuredCpu: Number(measured[1]) / 1000 } : {}),
    quietSeconds: seconds ? Number(seconds) : null }
})) })
export type BellaFindings = z.infer<typeof BellaFindings>
export const BellaIdentity = z.object({ principal_id: id('prn'), fleet_id: id('flt'), role: z.string() })
export const BellaCredential = z.object({ url: z.string(), token: z.string().min(1),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
const uuid = z.string().uuid()
const file = z.string().min(1)
const unique = (ids: (string | undefined)[]) => new Set(ids.filter(Boolean)).size === ids.filter(Boolean).length
const connection = z.object({
  teamId: uuid, fleetId: id('flt'), certificate: file, reader: file, computerId: uuid,
  workers: z.array(z.union([
    z.object({ workerId: id('mch'), computerId: uuid }).strict(),
    z.object({ workerId: id('mch'), label: z.string().trim().min(1).max(100) }).strict(),
    z.object({ computerId: uuid, state: z.enum(['absent', 'unjoined', 'stopped']), observedAt: stamp }).strict(),
  ])).min(1).max(200),
  projects: z.array(z.object({ projectId: uuid, builderellaId: id('prj') }).strict()).min(1).max(200),
  agentGrants: z.array(z.object({
    agentId: uuid, principalIds: z.array(id('prn')).min(1), projectIds: z.array(uuid).min(1),
  }).strict()).default([]),
  readerPrincipalId: id('prn').optional(),
  trustedChecks: z.array(BellaTrustedCheck).max(32).optional(),
  revisions: z.array(BellaRevisionBinding).max(32).optional(),
  grants: z.array(z.object({
    userId: uuid, principalIds: z.array(id('prn')).min(1),
    control: z.object({ credentials: file, principalId: id('prn'),
      subscriptions: z.array(z.object({
        jobId: DevBuildId, buildKey: z.string().min(1).max(256),
      }).strict()).default([]),
    }).strict().optional(),
  }).strict()).default([]),
}).strict().refine(c => unique(c.agentGrants.map(g => g.agentId))
  && c.agentGrants.every(g => g.projectIds.every(id => c.projects.some(p => p.projectId === id)))
  && unique((c.trustedChecks ?? []).map(check => check.id))
  && unique((c.revisions ?? []).map(row => row.buildKey))
  && unique((c.revisions ?? []).map(row => row.taskId + '/' + row.jobId))
  && (c.revisions ?? []).every(row => (c.revisions ?? []).every(other => row.jobId !== other.jobId
    || (row.snapshotId === other.snapshotId && row.project === other.project
      && row.principalId === other.principalId && row.repositoryId === other.repositoryId && row.head === other.head
      && row.role === other.role && row.checkId === other.checkId)))
  && (c.trustedChecks ?? []).every(check => !!c.readerPrincipalId && check.principalId !== c.readerPrincipalId
    && c.projects.some(p => p.builderellaId === check.project)
    && check.workerIds.every(workerId => c.workers.some(w => 'workerId' in w && 'computerId' in w && w.workerId === workerId))
    && !c.grants.some(grant => grant.control?.principalId === check.principalId)
    && unique(check.workerIds))
  && (c.revisions ?? []).every(row => c.projects.some(p => p.builderellaId === row.project))
  && unique(c.workers.map(w => 'workerId' in w ? w.workerId : undefined))
  && unique(c.workers.map(w => 'computerId' in w ? w.computerId : undefined))
  && unique(c.projects.map(p => p.builderellaId)) && unique(c.grants.map(g => g.userId))
  && c.grants.every(g => !g.control || (g.principalIds.includes(g.control.principalId)
    && unique(g.control.subscriptions.map(s => s.jobId)))))
export const BellaConnections = z.array(connection).refine(rows => unique(rows.map(c => c.teamId))
  && unique(rows.flatMap(c => c.projects.map(p => c.fleetId + p.builderellaId)))
  && unique(rows.flatMap(c => c.workers.map(w => 'workerId' in w ? c.fleetId + w.workerId : undefined))))
export type BellaConnection = z.infer<typeof connection>
