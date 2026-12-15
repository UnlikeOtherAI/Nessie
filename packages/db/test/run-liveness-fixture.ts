import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import type { RunStatus } from '@nessie/schemas'
import { recordRunAdmission } from '../src/independent-run-admission.js'

// One organization, room, agent and thread per suite, and runs placed in
// whatever liveness state a case needs. Seed-scoped throughout — other suites
// share this database — and every case cleans up what it made.

/** A client with enough connections for a holder, a waiter and the barrier probe. */
export const barrierClient = (): PrismaClient => {
  const url = new URL(process.env.DATABASE_URL!)
  url.searchParams.set('connection_limit', '6')
  return new PrismaClient({ datasources: { db: { url: url.toString() } } })
}

export type LivenessSeed = {
  agentId: string
  organizationId: string
  threadId: string
  cleanup: () => Promise<void>
}

export const seedLiveness = async (prisma: PrismaClient): Promise<LivenessSeed> => {
  const organization = await prisma.organization.create({ data: { name: `liveness ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Liveness', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'Liveness', projectId: project.id } })
  const channel = await prisma.channel.create({ data: {
    label: 'liveness', organizationId: organization.id, projectId: project.id, slug: `liveness-${randomUUID()}`,
    teamId: team.id, type: 'dm', visibility: 'private',
  } })
  const agent = await prisma.agent.create({ data: { name: 'Liveness', organizationId: organization.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  return {
    agentId: agent.id,
    organizationId: organization.id,
    threadId: thread.id,
    cleanup: async () => {
      const runs = await prisma.run.findMany({ where: { threadId: thread.id }, select: { id: true } })
      const runIds = runs.map((run) => run.id)
      await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'threadId' = ${thread.id}
        OR payload->>'runId' = ANY(${runIds}::text[])
        OR idempotency_key = ANY(${runIds.map((id) => `run-credit-budget:${id}`)}::text[])`)
      await prisma.$executeRaw(Prisma.sql`DELETE FROM task_sets WHERE execution_thread_id = ${thread.id}::uuid`)
      await prisma.run.deleteMany({ where: { threadId: thread.id } })
      await prisma.thread.delete({ where: { id: thread.id } })
      await prisma.channel.delete({ where: { id: channel.id } })
      await prisma.agent.delete({ where: { id: agent.id } })
      await prisma.team.delete({ where: { id: team.id } })
      await prisma.project.delete({ where: { id: project.id } })
      await prisma.organization.delete({ where: { id: organization.id } })
    },
  }
}

export type RunState = {
  status: RunStatus
  /** Seconds ago the executor last heartbeated; null for no heartbeat. */
  heartbeatAgoSeconds?: number | null
  executorToken?: string | null
  cancelRequested?: boolean
  /** Seconds from now (negative: past) of the Stop deadline. */
  cancelDeadlineInSeconds?: number | null
  waitKind?: string | null
  waitRef?: string | null
  /** Seconds from now (negative: past) of the wait's deadline. */
  waitExpiresInSeconds?: number | null
}

/** A run in exactly the given liveness state, written with the database clock. */
export const createRun = async (prisma: PrismaClient, seed: LivenessSeed, state: RunState): Promise<string> => {
  const run = await prisma.run.create({ data: { agentId: seed.agentId, threadId: seed.threadId } })
  const heartbeat = state.heartbeatAgoSeconds ?? null
  const deadline = state.cancelDeadlineInSeconds ?? null
  const waitExpires = state.waitExpiresInSeconds ?? null
  await prisma.$executeRaw(Prisma.sql`
    UPDATE runs SET
      status = ${state.status}::"RunStatus",
      executor_token = ${state.executorToken ?? null}::uuid,
      executor_heartbeat_at = CASE WHEN ${heartbeat}::int IS NULL THEN NULL
        ELSE now() - make_interval(secs => ${heartbeat}::int) END,
      cancel_requested_at = CASE WHEN ${state.cancelRequested ?? false} THEN now() ELSE NULL END,
      cancel_deadline_at = CASE WHEN ${deadline}::int IS NULL THEN NULL
        ELSE now() + make_interval(secs => ${deadline}::int) END,
      wait_kind = ${state.waitKind ?? null},
      wait_ref = ${state.waitRef ?? null},
      wait_expires_at = CASE WHEN ${waitExpires}::int IS NULL THEN NULL
        ELSE now() + make_interval(secs => ${waitExpires}::int) END
    WHERE id = ${run.id}::uuid
  `)
  return run.id
}

export type JobState = {
  status: 'pending' | 'processing' | 'done' | 'dead' | 'budget_held'
  /** For `processing`: seconds from now (negative: expired) of the lock. */
  lockInSeconds?: number
  attempt?: number
  maxAttempts?: number
  topic?: string
  idempotencyKey?: string
  payloadRunId?: string
}

/** A queue job linked to `runId` by the `queue_job_run_link` trigger, in the given state. */
export const createJob = async (
  prisma: PrismaClient,
  seed: LivenessSeed,
  runId: string,
  state: JobState,
): Promise<string> => {
  return prisma.$transaction(async tx => {
    const lock = state.lockInSeconds ?? null
    if ((state.topic ?? 'run.execute') === 'run.execute') await recordRunAdmission(tx, runId, true)
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      INSERT INTO queue_jobs (topic, payload, status, attempt, max_attempts, enqueued_at, locked_until, idempotency_key)
      VALUES (
        ${state.topic ?? 'run.execute'},
        ${JSON.stringify({ runId: state.payloadRunId ?? runId, threadId: seed.threadId, agentId: seed.agentId })}::jsonb,
        ${state.status}, ${state.attempt ?? 0}, ${state.maxAttempts ?? 3}, now(),
        CASE WHEN ${lock}::int IS NULL THEN NULL ELSE now() + make_interval(secs => ${lock}::int) END,
        ${state.idempotencyKey ?? null}
      )
      RETURNING id::text
    `)
    return rows[0]!.id
  })
}

/** Wait until a backend is blocked behind `holderPid`, so a race is proven to overlap. */
export const waitUntilBlockedBy = async (prisma: PrismaClient, holderPid: number): Promise<void> => {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw<{ blocked: boolean }[]>(Prisma.sql`
      SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${holderPid}::int = ANY(pg_blocking_pids(pid))) AS blocked
    `)
    if (rows[0]?.blocked) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`nothing blocked behind backend ${holderPid} within 10 s`)
}

/**
 * Hold a transaction open after `write`, at the row locks it took, until the
 * returned `release` is called. `pid` is its backend, for `waitUntilBlockedBy`.
 */
export const holdTransaction = async (
  prisma: PrismaClient,
  write: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<{ pid: number; release: () => Promise<void> }> => {
  let release!: () => void
  const released = new Promise<void>((resolve) => { release = resolve })
  let ready!: (pid: number) => void
  let failed!: (error: unknown) => void
  const held = new Promise<number>((resolve, reject) => { ready = resolve; failed = reject })
  const done = prisma.$transaction(async (tx) => {
    const [{ pid }] = await tx.$queryRaw<[{ pid: number }]>(Prisma.sql`SELECT pg_backend_pid() AS pid`)
    await write(tx)
    ready(pid)
    await released
  }, { maxWait: 10_000, timeout: 30_000 })
  done.catch(failed)
  const pid = await held
  return { pid, release: async () => { release(); await done } }
}
