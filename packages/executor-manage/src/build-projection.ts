import type { BellaConnection, BellaFleet, BellaFindings, BellaJob, BuildWorker, DevBuild } from '@nessie/schemas'
import { keyedDigest, type EncryptionKeyRingInput } from '@nessie/runtime'
import { BuildObservations, buildReasons, currentAttempt, signs } from './build-observations.js'

export type BuildScope = {
  config: BellaConnection
  grant: Omit<BellaConnection['grants'][number], 'userId'> & { userId?: string }
  projects: Map<string, string>
  computers: Map<string, { label: string; canManage: boolean }>
  encryption: EncryptionKeyRingInput
}
const observations = new BuildObservations()
const resources = (v: { cpu_milli: number; memory_bytes: number }) =>
  ({ cpu: v.cpu_milli / 1000, memory: v.memory_bytes })

export const projectWorkers = (scope: BuildScope, fleet?: BellaFleet) => {
  const workers: BuildWorker[] = []
  for (const binding of scope.config.workers) {
    const executorId = 'computerId' in binding ? binding.computerId : null
    const computer = executorId && scope.computers.get(executorId)
    if (executorId && !computer) continue
    const id = 'workerId' in binding ? binding.workerId : binding.computerId
    const label = 'label' in binding ? binding.label : computer ? computer.label : ''
    const base = { id, label, executorId, visibleBuilds: null,
      ceiling: null, reserved: null, free: null, advisory: false }
    if ('state' in binding) {
      const age = Date.now() - binding.observedAt
      workers.push({ ...base, reportedAt: binding.observedAt, state: age >= 0 && age <= 300_000 ? binding.state : 'unknown' })
      continue
    }
    const worker = fleet?.machines.find(m => m.id === id)
    if (!worker || !fleet) {
      workers.push({ ...base, reportedAt: null, state: 'unknown' })
      continue
    }
    const { flags, local_control: local } = worker
    const age = fleet.server_time - (worker.last_seen_at ?? 0)
    const state = !worker.connected || flags.includes('unreachable') ? 'offline'
      : flags.includes('stale') || age < 0 || age > 30_000 ? 'silent' : local.paused || flags.includes('user_paused') ? 'paused'
        : local.draining || flags.includes('draining') ? 'draining'
          : fleet.reconciling || worker.lifecycle !== 'ready' || flags.length ? 'limited' : 'ready'
    const ceiling = resources(worker.managed_ceiling)
    const reserved = resources(worker.reserved)
    const budget = worker.effective_budget ? resources(worker.effective_budget) : null
    workers.push({ ...base, state, reportedAt: worker.last_seen_at ?? null, ceiling, reserved,
      free: state === 'ready' && budget ? { cpu: Math.max(0, Math.min(ceiling.cpu, budget.cpu) - reserved.cpu),
        memory: Math.max(0, Math.min(ceiling.memory, budget.memory) - reserved.memory) } : null,
      advisory: worker.enforcement.cpu === 'advisory' || worker.enforcement.memory === 'advisory' })
  }
  return workers
}

export const stopProof = (scope: BuildScope, job: BellaJob, epoch: number, observedAt: number) => {
  const attempt = currentAttempt(job)
  const control = scope.grant.control
  return keyedDigest(scope.encryption, 'builderella.stop', JSON.stringify([
    scope.config.teamId, scope.grant.userId, scope.config.fleetId, epoch, scope.config.computerId,
    job.project_id, job.principal_id, job.snapshot_id, job.id, job.phase, attempt?.id, attempt?.generation,
    attempt?.machine_id, scope.config.workers.find(w => 'workerId' in w && w.workerId === attempt?.machine_id),
    scope.config.projects.find(p => p.builderellaId === job.project_id)?.projectId,
    control?.subscriptions.find(s => s.jobId === job.id)?.buildKey, observedAt,
  ]))
}

const safeLabel = (text: string) => /^[\p{L}\p{N}][\p{L}\p{N}._ -]{0,79}$/u.test(text) ? text : ''

export const projectJob = (scope: BuildScope, fleet: BellaFleet, findings: BellaFindings | null,
  workers: BuildWorker[], job: BellaJob, detail: boolean, observe = true): DevBuild | null => {
  const project = scope.projects.get(job.project_id)
  if (!project || !scope.grant.principalIds.includes(job.principal_id) || job.environment_id) return null
  const attempt = currentAttempt(job)
  const queued = job.phase === 'queued' || job.phase === 'capturing'
  const worker = attempt && !queued ? workers.find(w => w.id === attempt.machine_id) : undefined
  if (attempt && !queued && (!worker || !fleet.machines.some(m => m.id === worker.id))) return null
  if (!attempt && !queued && job.phase !== 'finished') return null
  const active = queued ? undefined : attempt
  const reports = findings?.findings.filter(f => f.job_id === job.id && active && f.attempt_id === active.id) ?? []
  const kinds = new Set(reports.map(f => f.kind))
  const quietSeconds = reports.find(f => f.quietSeconds !== null)?.quietSeconds ?? null
  const uncertain = !!active && !active.released_at && (active.uncertain || worker?.state === 'silent' || worker?.state === 'offline')
  const quiet = kinds.has('quiet_attempt') || kinds.has('no_first_output')
  const reportedAt = worker?.reportedAt ?? null
  const steps = (active?.steps ?? []).map(s => ({
    name: safeLabel(s.name), status: s.state, start: s.started_at ?? null, end: s.finished_at ?? null,
  }))
  const lastStepChangeAt = Math.max(0, ...steps.map(s => s.end ?? s.start ?? 0)) || null
  const usage = !uncertain && !fleet.reconciling && findings && !kinds.has('telemetry_unavailable')
    && job.phase === 'executing' ? active?.usage : undefined
  const history = !observe ? [] : observations.sample(JSON.stringify([
    scope.config.teamId, fleet.fleet_id, fleet.controller_epoch, job.id, active?.id, active?.machine_id,
  ]), usage && reportedAt ? {
    at: reportedAt, cpuMs: usage.cpu_time_ms, memory: usage.memory_current_bytes, step: lastStepChangeAt,
  } : null)
  const reasons = buildReasons(job)
  const control = scope.grant.control
  const canStop = detail && !fleet.reconciling && !uncertain && !job.outcome && !job.cancel_requested
    && control?.principalId === job.principal_id && ['queued', 'preparing', 'executing'].includes(job.phase)
    && (queued || (worker?.executorId && scope.computers.get(worker.executorId)?.canManage))
  const observedAt = fleet.server_time
  const facts = {
    phase: job.phase, uncertain, quiet, history, requested: job.cancel_requested,
    released: !attempt ? job.phase === 'finished' : !!attempt.released_at && job.cleanup === 'released',
    cpu: history.at(-1)?.cpu ?? null, memory: usage?.memory_current_bytes ?? null,
    reserved: resources(active?.reserved ?? job.envelope.initial),
  }
  return {
    ...facts, quietSeconds, id: job.id, name: safeLabel(job.recipe), project, machineId: worker?.id ?? null,
    createdAt: job.created_at, startedAt: active?.started_at ?? null, exitedAt: active?.exited_at ?? (job.phase === 'finished' ? job.updated_at ?? null : null),
    releasedAt: active?.released_at ?? null, observedAt, reportedAt, lastStepChangeAt,
    steps, reasons, cleanup: job.cleanup, processes: usage?.processes ?? null, cpuMs: usage?.cpu_time_ms ?? null,
    sign: signs(facts, reasons.length > 0 && reasons.every(r => r.permanent), job.outcome?.type === 'cancelled'),
    subscription: !!control?.subscriptions.some(s => s.jobId === job.id),
    stop: canStop ? { observedAt, proof: stopProof(scope, job, fleet.controller_epoch, observedAt) } : null,
  }
}
