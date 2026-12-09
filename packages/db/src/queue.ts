import { assertRunAdmission } from './independent-run-admission.js'
import { captureRunAuthorityOrigin } from './run-authority.js'
import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import { withDelegatedSystemDmIdentity } from '@nessie/schemas'
import type { OrchestrateDecideJobPayload, RunExecuteJobPayload } from '@nessie/schemas'

// Prisma-level queue enqueue primitives shared by the API and the worker. The
// queue is a plain Postgres table (`queue_jobs`); inserting the job row inside
// the caller's transaction is what makes run creation + enqueue atomic.
// Both apps' queue modules re-export these so existing call sites keep their
// import paths.

/**
 * The channel every queue consumer listens on; the payload is the topic. A
 * consumer claims when its topic is named and does not poll, so every write
 * that makes a job claimable — an insert, a nack back to `pending`, a held job
 * released — announces it. The announcement rides the writing statement (or
 * its transaction), so it is delivered at commit and never before the row can
 * be read. A delayed job is announced too: consumers re-arm their timer for the
 * earliest future job on that topic.
 */
export const QUEUE_NOTIFY_CHANNEL = 'nessie_queue'

/**
 * Announce a topic for a write that makes a job claimable without going
 * through `enqueueQueueJob` — a Prisma `queueJob.create`, or a status flipped
 * back to `pending`. Call it on the same client (transaction) as that write.
 */
export const notifyQueueTopic = async (
  prisma: Pick<PrismaClient, '$executeRaw'>,
  topic: string,
): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`SELECT pg_notify(${QUEUE_NOTIFY_CHANNEL}, ${topic})`)
}

export const enqueueQueueJob = async (
  prisma: Pick<PrismaClient, '$executeRaw'>,
  input: {
    delayMs?: number
    /** An exact UTC instant; independent of transaction-start time and application clock skew. */
    availableAt?: Date
    idempotencyKey?: string
    maxAttempts?: number
    payload: unknown
    topic: string
    /**
     * With an idempotency key already taken: `ignore` (the default) adds
     * nothing; `lock` adds nothing either, but row-locks the job holding the
     * key until the caller's transaction ends. A handler that releases the
     * key (sets it null) before reading what the job is about then waits for
     * every transaction that relied on the job — a document trigger's quiet
     * window, whose saves must all be seen by the job they coalesced into.
     */
    onConflict?: 'ignore' | 'lock'
  },
): Promise<boolean> => {
  const encodedPayload = JSON.stringify(input.payload)
  const maxAttempts = input.maxAttempts ?? 3
  const delayMs = input.delayMs ?? 0
  if (input.availableAt && input.delayMs !== undefined) {
    throw new Error('Choose availableAt or delayMs, not both.')
  }
  const availableAt = input.availableAt
    ? Prisma.sql`${input.availableAt}::timestamptz`
    : Prisma.sql`now() + (${delayMs} * interval '1 millisecond')`

  if (input.idempotencyKey && input.onConflict === 'lock') {
    const touched = await prisma.$executeRaw(
      Prisma.sql`
        INSERT INTO queue_jobs (topic, payload, status, attempt, max_attempts, enqueued_at, idempotency_key)
        VALUES (
          ${input.topic},
          ${encodedPayload}::jsonb,
          'pending',
          0,
          ${maxAttempts},
          ${availableAt},
          ${input.idempotencyKey}
        )
        ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL
        DO UPDATE SET idempotency_key = queue_jobs.idempotency_key
        RETURNING pg_notify(${QUEUE_NOTIFY_CHANNEL}, topic)
      `,
    )
    return Number(touched) > 0
  }

  if (input.idempotencyKey) {
    const inserted = await prisma.$executeRaw(
      Prisma.sql`
        INSERT INTO queue_jobs (
          topic,
          payload,
          status,
          attempt,
          max_attempts,
          enqueued_at,
          idempotency_key
        )
        VALUES (
          ${input.topic},
          ${encodedPayload}::jsonb,
          'pending',
          0,
          ${maxAttempts},
          ${availableAt},
          ${input.idempotencyKey}
        )
        ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
        RETURNING pg_notify(${QUEUE_NOTIFY_CHANNEL}, topic)
      `,
    )

    return Number(inserted) > 0
  }

  await prisma.$executeRaw(
    Prisma.sql`
      INSERT INTO queue_jobs (
        topic,
        payload,
        status,
        attempt,
        max_attempts,
        enqueued_at
      )
      VALUES (
        ${input.topic},
        ${encodedPayload}::jsonb,
        'pending',
        0,
        ${maxAttempts},
        ${availableAt}
      )
      RETURNING pg_notify(${QUEUE_NOTIFY_CHANNEL}, topic)
    `,
  )

  return true
}

export const enqueueRunExecution = async (
  prisma: Pick<PrismaClient, '$executeRaw' | '$queryRaw'>,
  payload: RunExecuteJobPayload,
  idempotencyKey?: string,
  pendingSeq?: bigint,
): Promise<boolean> => {
  await assertRunAdmission(prisma, payload, pendingSeq)
  payload = { ...payload,
    actorContext: await captureRunAuthorityOrigin(prisma, payload.runId, payload.actorContext, payload) }
  // A credit cap is advice to the run, never a hold: the agent's default and
  // an explicit launch cap are read at the one admission point every producer
  // shares, and the smaller is frozen into the job so the run is told the same
  // figure its admission saw. The run is claimable at once either way
  // (docs/standards/tech-and-run-budgets.md → "Credit caps are advice").
  const agentCaps = await prisma.$queryRaw<Array<{ default_run_credit_cap: Prisma.Decimal | null }>>(
    Prisma.sql`SELECT default_run_credit_cap FROM agents WHERE id = ${payload.agentId}::uuid`,
  )
  if (agentCaps.length !== 1) throw new Error('RUN_AGENT_NOT_FOUND')
  const agentCap = agentCaps[0]!.default_run_credit_cap?.toString()
  const explicitCap = payload.creditBudgetIntent?.limitCredits
  const toMicrocredits = (value: string): bigint => {
    const [integer, fraction = ''] = value.split('.')
    return BigInt(integer!) * 1_000_000n + BigInt(fraction.padEnd(6, '0') || '0')
  }
  const effectiveCap = agentCap === undefined ? explicitCap
    : explicitCap === undefined ? agentCap
      : toMicrocredits(agentCap) <= toMicrocredits(explicitCap) ? agentCap : explicitCap
  const admittedPayload = effectiveCap === undefined ? payload : {
    ...payload, creditBudgetIntent: { limitCredits: effectiveCap },
  }
  const enqueued = await enqueueQueueJob(prisma, {
    idempotencyKey,
    payload: admittedPayload,
    topic: 'run.execute',
  })
  return enqueued
}

/**
 * Waking an agent from a live human turn — and the one place the delegated
 * identity a single-member system DM implies is stamped.
 *
 * Four routes reach this: a typed message, an agent-card press, an invited
 * agent's mention replay, and the worker's own `send_message` tool. The stamp
 * used to live at the first of them only, so the Agent Designer — whose whole
 * interaction style is card-driven — lost every identity-delegated tool
 * exactly where it is most used, and said so truthfully. Resolving the
 * destination here, from the channel id the payload already carries, is what
 * makes a fifth wake path correct without its author having to know this rule
 * exists.
 *
 * It lives beside `enqueueQueueJob` rather than in the api because the worker
 * reaches the same topic: a rule that exists in two forks is a rule the next
 * wake path gets wrong again.
 *
 * One indexed read per agent-waking message. It is deliberately not optional:
 * a caller-supplied `systemChannelType` would be exactly the thing a new path
 * forgets to pass.
 */
export const enqueueOrchestrateDecide = async (
  prisma: Pick<PrismaClient, '$executeRaw' | 'channel'>,
  payload: OrchestrateDecideJobPayload,
  idempotencyKey?: string,
): Promise<boolean> => {
  const destination = await prisma.channel.findUnique({
    select: { systemChannelType: true },
    where: { id: payload.channelId },
  })
  return enqueueQueueJob(prisma, {
    idempotencyKey,
    payload: {
      ...payload,
      actorContext: withDelegatedSystemDmIdentity(payload.actorContext, {
        systemChannelType: destination?.systemChannelType ?? null,
      }),
    },
    topic: 'orchestrate.decide',
  })
}

/**
 * A run waiting for a busy model service, or otherwise retried later, sits as a
 * delayed `run.execute` job (`queue_jobs.run_id`). Stop or Pause makes that job
 * claimable now, so the claim honours it at once rather than when the wait
 * would have ended (docs/standards/context-capacity.md). Announced in the same
 * statement, like every write that makes a job claimable. Returns how many jobs
 * were brought forward.
 */
export const wakeDelayedRunJob = async (
  prisma: Pick<PrismaClient, '$executeRaw'>,
  runId: string,
): Promise<number> => prisma.$executeRaw(Prisma.sql`
  UPDATE queue_jobs SET enqueued_at = now()
  WHERE run_id = ${runId}::uuid AND status = 'pending' AND enqueued_at > now()
  RETURNING pg_notify(${QUEUE_NOTIFY_CHANNEL}, topic)
`)
