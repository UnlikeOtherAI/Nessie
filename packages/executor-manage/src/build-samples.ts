import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { builderellaController, readBuilderellaConnections } from '@nessie/runtime'
import type { BellaConnection, BellaFindings, BellaFleet, BellaJob } from '@nessie/schemas'
import { currentAttempt, type BuildPoint } from './build-observations.js'

type Store = Pick<PrismaClient, 'devBuildSample'>

export const samplePoint = (team: string, fleet: BellaFleet, job: BellaJob, reports: BellaFindings | null) => {
  if (!reports || fleet.reconciling || job.phase !== 'executing' || job.outcome) return null
  const a = currentAttempt(job)
  if (!a?.usage || a.uncertain || a.exited_at || a.released_at || !a.started_at) return null
  const worker = fleet.machines.find(m => m.id === a.machine_id)
  const at = worker?.last_seen_at
  if (!worker?.connected || worker.lifecycle === 'stopped' || !at || at < a.started_at || at > fleet.server_time || fleet.server_time - at > 15_000
    || worker.flags.some(flag => flag === 'stale' || flag === 'unreachable')
    || reports.findings.some(f => f.job_id === job.id && (!f.attempt_id || f.attempt_id === a.id)
      && f.kind === 'telemetry_unavailable')) return null
  const stream = createHash('sha256').update(JSON.stringify([
    team, fleet.fleet_id, fleet.controller_epoch, job.id, job.project_id, job.principal_id,
    a.id, a.machine_id, a.generation, a.started_at, a.steps.map(s => [s.state, s.started_at, s.finished_at]),
  ])).digest('hex')
  return { stream, at, cpuMs: a.usage.cpu_time_ms, memory: a.usage.memory_current_bytes }
}

export const readBuildSamples = async (db: Store, streams: string[], now: number) => {
  const result = new Map<string, BuildPoint[]>()
  if (streams.length) {
    const rows = await db.devBuildSample.findMany({
      where: { stream: { in: streams }, at: { gte: now - 100_000, lte: now } },
      orderBy: { at: 'asc' },
    })
    for (const row of rows) {
      const group = result.get(row.stream) ?? []
      group.push({ at: Number(row.at), cpuMs: Number(row.cpuMs), memory: Number(row.memory) })
      result.set(row.stream, group)
    }
  }
  return result
}

export const storeBuildSamples = async (db: Store, points: (BuildPoint & { stream: string })[]) => {
  const data = points.map(point => ({ ...point, bucket: Math.floor(point.at / 4000) }))
  if (data.length) await db.devBuildSample.createMany({ data, skipDuplicates: true })
}

export const expiredBuildSamples = (now: number) => ({ at: { lt: now - 120_000 } })

type Reconcile = (connection: BellaConnection, binding: NonNullable<BellaConnection['revisions']>[number],
  job: BellaJob, fleet: BellaFleet) => Promise<void>

const sampleConnection = async (db: Store, connection: BellaConnection, reconcile?: Reconcile) => {
  const client = await builderellaController(connection, connection.reader)
  const [jobs, fleet, reports] = await Promise.all([client.jobs(), client.fleet(), client.findings()])
  const data = jobs.flatMap(job => {
    if (job.environment_id || !connection.projects.some(p => p.builderellaId === job.project_id)) return []
    const point = samplePoint(connection.teamId, fleet, job, reports)
    if (!point || !connection.workers.some(w => 'workerId' in w && w.workerId === currentAttempt(job)?.machine_id)) return []
    return [point]
  })
  await storeBuildSamples(db, data)
  if (!reconcile || fleet.reconciling) return
  const subscribed = connection.revisions?.filter(row => row.wakeAgentId) ?? []
  let failed = false
  for (let offset = 0; offset < subscribed.length; offset += 4) {
    const batch = await Promise.allSettled(subscribed.slice(offset, offset + 4).map(async row => {
      const job = await client.job(row.jobId)
      await reconcile(connection, row, job, fleet)
    }))
    if (batch.some(result => result.status === 'rejected')) failed = true
  }
  if (failed) throw new Error('Could not reconcile linked builds.')
}

/** One bounded window per configured attempt. No job metadata or controller credentials are retained. */
export const sampleBuilds = async (db: Store, reconcile?: Reconcile) => {
  await db.devBuildSample.deleteMany({ where: expiredBuildSamples(Date.now()) })
  const connections = await readBuilderellaConnections()
  let failed = false
  for (let offset = 0; offset < connections.length; offset += 4) {
    const batch = connections.slice(offset, offset + 4)
    const results = await Promise.allSettled(batch.map(connection => sampleConnection(db, connection, reconcile)))
    if (results.some(r => r.status === 'rejected')) failed = true
  }
  if (failed) throw new Error('Builderella sampling unavailable.')
}
