import type { BellaConnection, BellaFleet, BellaFindings, BellaJob, BuildWorker, DevBuild } from '@nessie/schemas'
import { keyedDigest, type EncryptionKeyRingInput } from '@nessie/runtime'
import { DevBuildSchema } from '@nessie/schemas'
import { samplePoint } from './build-samples.js'
import { measureBuild, buildReasons, currentAttempt, signs, type BuildPoint } from './build-observations.js'

export type BuildScope = {
  config: BellaConnection
  grant: Omit<BellaConnection['grants'][number], 'userId'> & { userId?: string }
  projects: Map<string, string>
  controlProjects: Set<string>
  computers: Map<string, { label: string; canManage: boolean }>
  encryption: EncryptionKeyRingInput
}

const resources = (v: { cpu_milli: number; memory_bytes: number }) =>
  ({ cpu: v.cpu_milli / 1000, memory: v.memory_bytes })

const externalResources = (v: { cpu_milli: number; memory_bytes: number; disk_bytes?: number }) => ({
  cpu: v.cpu_milli / 1000,
  memory: v.memory_bytes,
  ...(v.disk_bytes && v.disk_bytes > 0 ? { disk: v.disk_bytes } : {}),
})

const clipped = (text: string, limit: number) => text.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '')
const cleanText = (text: string, limit: number) =>
  clipped(text.replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim(), limit)

const projectShare = (
  share: NonNullable<BellaFleet['machines'][number]['external_reservations']>[number]['share'],
  reserved: { cpu: number; memory: number; disk?: number },
  exclusive: boolean,
): NonNullable<BuildWorker['externalReservations']>[number]['share'] => {
  if (share.kind === 'whole' || exclusive) return { kind: 'whole' }
  if (share.kind === 'percent' && 'cpu_percent' in share && 'memory_percent' in share) {
    const disk = 'disk_bytes' in share && share.disk_bytes > 0 ? share.disk_bytes : undefined
    return {
      kind: 'percent',
      cpuPercent: Math.min(100, share.cpu_percent),
      memoryPercent: Math.min(100, share.memory_percent),
      ...(disk !== undefined ? { disk } : {}),
    }
  }
  if (share.kind === 'resources' && 'cpu_milli' in share && 'memory_bytes' in share) {
    const disk = 'disk_bytes' in share && share.disk_bytes > 0 ? share.disk_bytes : undefined
    return {
      kind: 'resources',
      cpu: share.cpu_milli / 1000,
      memory: share.memory_bytes,
      ...(disk !== undefined ? { disk } : {}),
    }
  }
  return {
    kind: 'resources',
    cpu: reserved.cpu,
    memory: reserved.memory,
    ...(reserved.disk ? { disk: reserved.disk } : {}),
  }
}

export const projectWorkers = (scope: BuildScope, fleet?: BellaFleet) => {
  const workers: BuildWorker[] = []
  for (const binding of scope.config.workers) {
    const executorId = 'computerId' in binding ? binding.computerId : null
    // A label alone is no evidence that a team rule may disclose this worker.
    if (!executorId && !scope.grant.userId) continue
    const computer = executorId && scope.computers.get(executorId)
    if (executorId && !computer) continue
    const id = 'workerId' in binding ? binding.workerId : binding.computerId
    const label = 'label' in binding ? binding.label : computer ? computer.label : ''
    const base = { id, label: clipped(label, 100), executorId, visibleBuilds: null,
      ceiling: null, reserved: null, free: null, advisory: false }
    if ('state' in binding) {
      const age = Date.now() - binding.observedAt
      const fresh = age >= 0 && age <= 300_000
      workers.push({ ...base, reportedAt: binding.observedAt, state: fresh ? binding.state : 'unknown',
        enrollment: fresh && binding.state !== 'absent' ? 'installed' : fresh ? undefined : 'unchecked' })
      continue
    }
    const worker = fleet?.machines.find(m => m.id === id)
    if (!worker || !fleet) {
      workers.push({ ...base, reportedAt: null, state: 'unknown', enrollment: 'unchecked' })
      continue
    }
    const { flags, local_control: local } = worker
    const age = fleet.server_time - (worker.last_seen_at ?? 0)
    const externalExclusive = worker.external_exclusive === true
    const state = worker.lifecycle === 'stopped' ? 'stopped' : !worker.connected || flags.includes('unreachable') ? 'offline'
      : !worker.last_seen_at || age < 0 ? 'unknown'
        : flags.includes('stale') || age > 30_000 ? 'silent' : local.paused || flags.includes('user_paused') ? 'paused'
        : local.draining || flags.includes('draining') ? 'draining'
          : externalExclusive ? 'reserved'
            : fleet.reconciling || worker.lifecycle !== 'ready' || flags.length ? 'limited' : 'ready'
    const ceiling = resources(worker.managed_ceiling)
    const reserved = resources(worker.reserved)
    const budget = worker.effective_budget ? resources(worker.effective_budget) : null
    const externalReserved = worker.external_reserved
      && (worker.external_reserved.cpu_milli > 0
        || worker.external_reserved.memory_bytes > 0
        || (worker.external_reserved.disk_bytes ?? 0) > 0)
      ? externalResources(worker.external_reserved) : undefined
    const externalReservations = worker.external_reservations?.length
      ? worker.external_reservations.slice(0, 16).map(r => {
          const withheld = externalResources(r.resources)
          return {
            id: r.id,
            share: projectShare(r.share, withheld, r.exclusive),
            exclusive: r.exclusive,
            reserved: withheld,
            owner: cleanText(r.owner_name, 80),
            reason: cleanText(r.reason, 120),
            createdAt: r.created_at,
            expiresAt: r.expires_at ?? null,
          }
        })
      : undefined
    const baselineReserve = worker.policy ? {
      cpuPercent: Math.min(100, worker.policy.foreground_cpu_percent),
      memoryPercent: Math.min(100, worker.policy.foreground_memory_percent),
      memoryMinBytes: worker.policy.foreground_memory_min_bytes,
    } : undefined
    const extCpu = externalExclusive ? ceiling.cpu : (externalReserved?.cpu ?? 0)
    const extMem = externalExclusive ? ceiling.memory : (externalReserved?.memory ?? 0)
    const effectiveCeilingCpu = Math.max(0, ceiling.cpu - extCpu)
    const effectiveCeilingMem = Math.max(0, ceiling.memory - extMem)
    const free = state === 'reserved'
      ? { cpu: 0, memory: 0 }
      : state === 'ready' && budget
        ? {
            cpu: Math.max(0, Math.min(effectiveCeilingCpu, budget.cpu) - reserved.cpu),
            memory: Math.max(0, Math.min(effectiveCeilingMem, budget.memory) - reserved.memory),
          }
        : null
    workers.push({
      ...base, state, enrollment: state === 'offline' ? 'offline' : state === 'silent' ? 'stale' : 'enrolled',
      reportedAt: worker.last_seen_at ?? null, ceiling, reserved, free,
      advisory: worker.enforcement.cpu === 'advisory' || worker.enforcement.memory === 'advisory',
      ...(baselineReserve ? { baselineReserve } : {}),
      ...(externalExclusive ? { externalExclusive: true } : {}),
      ...(externalReserved ? { externalReserved } : {}),
      ...(externalReservations ? { externalReservations } : {}),
    })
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

const safeLabel = (text: string) => /^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u.test(text)
  ? clipped(text, 80) : ''

const stepWindow = (steps: BellaJob['attempts'][number]['steps']) => {
  const running = steps.findIndex(s => s.state === 'running')
  const failed = steps.findIndex(s => ['failed', 'timed_out', 'stopped'].includes(s.state))
  let end = running >= 0 ? running + 1 : failed >= 0 ? failed + 1 : steps.length
  if (running < 0 && failed < 0) {
    while (end > 1 && ['pending', 'ready', 'skipped'].includes(steps[end - 1]!.state)) end--
  }
  return { end, start: Math.max(0, end - 32), current: running >= 0 ? running + 1 : null }
}

export const projectJob = (scope: BuildScope, fleet: BellaFleet, findings: BellaFindings | null,
  workers: BuildWorker[], job: BellaJob, human: boolean,
  samples: ReadonlyMap<string, BuildPoint[]> = new Map(), detail = human): DevBuild | null => {
  const project = scope.projects.get(job.project_id)
  const mapping = scope.config.projects.find(p => p.builderellaId === job.project_id)
  if (!mapping || !project || !scope.grant.principalIds.includes(job.principal_id) || job.environment_id) return null
  const attempt = currentAttempt(job)
  const queued = job.phase === 'queued' || job.phase === 'capturing'
  const worker = attempt && !queued ? workers.find(w => w.id === attempt.machine_id) : undefined
  if (attempt && !queued && (!worker || (job.phase !== 'finished' && !fleet.machines.some(m => m.id === worker.id)))) return null
  if (!attempt && !queued && job.phase !== 'finished') return null
  const active = queued ? undefined : attempt
  const reports = findings?.findings.filter(f => f.job_id === job.id && active && f.attempt_id === active.id) ?? []
  const kinds = new Set(reports.map(f => f.kind))
  const quietSeconds = reports.find(f => f.quietSeconds !== null)?.quietSeconds ?? null
  const uncertain = !!active && !active.released_at
    && (active.uncertain || !worker || ['silent', 'offline', 'unknown', 'stopped'].includes(worker.state))
  const quiet = job.phase === 'executing' && (kinds.has('quiet_attempt') || kinds.has('no_first_output'))
  const reportedAt = worker?.reportedAt ?? null
  const allSteps = active?.steps ?? []
  const window = stepWindow(allSteps)
  const steps = (detail ? allSteps.slice(window.start, window.end) : []).map(s => ({
    name: safeLabel(s.name), status: s.state, start: s.started_at ?? null, end: s.finished_at ?? null,
  }))
  const lastStepChangeAt = allSteps.reduce((last, s) => Math.max(last, s.finished_at ?? s.started_at ?? 0), 0) || null
  const point = samplePoint(scope.config.teamId, fleet, job, findings)
  const usage = point ? active?.usage : undefined
  const stream = point && samples.get(point.stream)
  const history = point ? measureBuild(stream ?? [], point) : []
  const previous = stream?.find(sample => sample.at === point?.at)
  const conflict = point && previous && (previous.cpuMs !== point.cpuMs || previous.memory !== point.memory)
    ? previous : null
  const measured = reports.find(r => r.measuredCpu !== undefined)?.measuredCpu
  const reasons = buildReasons(job)
  const control = scope.grant.control
  const canStop = !!(detail && !fleet.reconciling && !uncertain && !job.outcome && !job.cancel_requested
    && scope.controlProjects.has(job.project_id) && control?.principalId === job.principal_id
    && ['queued', 'preparing', 'executing'].includes(job.phase)
    && (queued || (worker?.executorId && scope.computers.get(worker.executorId)?.canManage)))
  const observedAt = fleet.server_time
  const facts = {
    phase: job.phase, uncertain, quiet, quietSeconds, history, requested: job.cancel_requested,
    released: !active ? job.phase === 'finished' : !!active.released_at && job.cleanup === 'released',
    cpu: usage ? history.at(-1)?.cpu ?? measured ?? null : null,
    memory: conflict?.memory ?? usage?.memory_current_bytes ?? null,
    reserved: resources(active?.reserved ?? job.envelope.initial),
  }
  const outcome = DevBuildSchema.shape.outcome.safeParse(job.outcome?.type)
  return {
    ...facts, history: detail ? history : [], id: job.id, name: safeLabel(job.recipe), project: clipped(project, 120),
    projectId: mapping.projectId, machineId: worker?.id ?? null, stepCount: allSteps.length,
    stepOffset: detail ? window.start : 0, currentStep: window.current,
    outcome: outcome.success ? outcome.data : null,
    attempt: active ? { id: active.id, generation: active.generation } : null,
    sessionId: job.session && /^ses_[0-9a-f]{32}$/.test(job.session.id) ? job.session.id : null,
    createdAt: job.created_at, startedAt: active?.started_at ?? null, exitedAt: active?.exited_at ?? (job.phase === 'finished' ? job.updated_at ?? null : null),
    releasedAt: active?.released_at ?? null, observedAt, reportedAt, lastStepChangeAt,
    steps, reasons, cleanup: queued ? 'not_started' : job.cleanup, processes: usage?.processes ?? null,
    cpuMs: conflict?.cpuMs ?? usage?.cpu_time_ms ?? null,
    sign: signs(conflict || !usage?.processes ? { ...facts, history: [] } : facts,
      reasons.length > 0 && reasons.every(r => r.permanent), job.outcome?.type === 'cancelled'),
    reviewable: canStop, subscription: human && canStop && !!control?.subscriptions.some(s => s.jobId === job.id),
    stop: human && canStop ? { observedAt, proof: stopProof(scope, job, fleet.controller_epoch, observedAt) } : null,
  }
}
