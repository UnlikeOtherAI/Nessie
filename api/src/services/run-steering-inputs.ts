import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { detectSecrets, parseRunId, type RunStatus } from '@nessie/schemas'

import type { RunSteeringInputView } from '../contracts/messaging.js'
import { loadRunForActor } from './run-access.js'

/**
 * Thought steers: what a person types into a working run's thought process,
 * addressed to that run alone and never a chat message
 * (docs/standards/tech-and-run-budgets.md → "A message reaches a working run").
 * The row is written here; the worker takes it at its next boundary or marks
 * it dropped when the run ends first, and nothing deletes it.
 */

export const STEERING_INPUT_SELECT = {
  id: true,
  runId: true,
  userId: true,
  content: true,
  createdAt: true,
  takenAt: true,
  chunkId: true,
  droppedAt: true,
  dropReason: true,
  sentToChatAt: true,
  sentMessageId: true,
} as const satisfies Prisma.RunSteeringInputSelect

export type SteeringInputRow = Prisma.RunSteeringInputGetPayload<{ select: typeof STEERING_INPUT_SELECT }>

// The row's outcome is the record: taken (with the chunk it was read as) or
// dropped (with why), never both — the table's CHECK guarantees it.
export const toSteeringInputView = (row: SteeringInputRow): RunSteeringInputView => {
  const state = row.takenAt ? 'taken' : row.droppedAt ? 'dropped' : 'waiting'
  return {
    id: row.id,
    runId: parseRunId(row.runId),
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    state,
    dropReason: state === 'dropped' ? row.dropReason : null,
    // BigInt ids never survive JSON.stringify; chunk ids travel as decimal strings.
    chunkId: row.chunkId?.toString() ?? null,
    sentToChatAt: row.sentToChatAt?.toISOString() ?? null,
    sentMessageId: row.sentMessageId ?? null,
  }
}

/** Keep the chat send's receipt in the same transaction as the accepted message. */
export const recordThoughtSteerChatSend = async (
  tx: Prisma.TransactionClient,
  message: {
    clientMessageId: string | null; createdAt: Date; id: string; rootMessageId: string | null
    threadId: string; userId: string | null
  },
): Promise<void> => {
  // Ordinary composer keys need not be UUIDs; only a thought input's key can match.
  const key = z.string().uuid().safeParse(message.clientMessageId)
  if (!message.userId || !key.success) return
  await tx.runSteeringInput.updateMany({
    where: {
      id: key.data, userId: message.userId, droppedAt: { not: null }, sentToChatAt: null,
      run: { threadId: message.threadId, replyRootMessageId: message.rootMessageId },
    },
    data: { sentToChatAt: message.createdAt, sentMessageId: message.id },
  })
}

export type SteerRunResult =
  // Missing, outside the caller's team, or not a run that takes steers from them.
  | { kind: 'not_found' }
  | { kind: 'not_steerable'; status: RunStatus }
  // The retry key already names another person's or another run's input.
  | { kind: 'id_conflict' }
  | { kind: 'credential' }
  | { kind: 'created'; input: RunSteeringInputView }
  | { kind: 'existing'; input: RunSteeringInputView }

type SteerRunInput = {
  sourceActor?: import('@nessie/schemas').AuthorizedActionContext
  organizationId: string
  /** The caller's selected team: a run of another team is a missing one. */
  teamId: string
  userId: string
  runId: string
  id: string
  content: string
}

// A repeat of the same retry key by the same person for the same run is the
// same input, whatever has happened to the run since; the same key anywhere
// else is a conflict, never a second row.
const repeatOf = async (
  tx: Prisma.TransactionClient,
  input: { id: string; runId: string; userId: string },
): Promise<SteerRunResult | null> => {
  const row = await tx.runSteeringInput.findUnique({ where: { id: input.id }, select: STEERING_INPUT_SELECT })
  if (!row) return null
  return row.runId === input.runId && row.userId === input.userId
    ? { kind: 'existing', input: toSteeringInputView(row) }
    : { kind: 'id_conflict' }
}

/**
 * Keep a thought steer for a working run. Allowed only to the run's stored
 * steering requester (`Run.steeringRequesterUserId`), only while the run is
 * `running`, and only inside the caller's selected team; everyone else is told
 * the run does not exist. A credential is refused before anything is written.
 */
export const steerRun = async (prisma: PrismaClient, input: SteerRunInput): Promise<SteerRunResult> => {
  // The one entitlement every run lifecycle action asks: the agent and the
  // room are the caller's to reach inside the selected team.
  const run = await loadRunForActor(prisma, input.runId, {
    sourceActor: input.sourceActor,
    organizationId: input.organizationId,
    teamId: input.teamId,
    userId: input.userId,
  })
  if (!run) return { kind: 'not_found' }

  return prisma.$transaction(async (tx): Promise<SteerRunResult> => {
    // SHARE-lock the run: it cannot leave `running` between this check and the
    // insert's commit. The worker marks a run's waiting inputs dropped only
    // after its status has left `running`, so an input written here is always
    // either read by the run or marked with why it was not.
    const [locked] = await tx.$queryRaw<Array<{ status: RunStatus; requester: string | null }>>(Prisma.sql`
      SELECT status::text AS status, steering_requester_user_id::text AS requester
      FROM runs WHERE id = ${run.id}::uuid FOR SHARE
    `)
    if (!locked || locked.requester !== input.userId) return { kind: 'not_found' }

    const keys = { id: input.id, runId: run.id, userId: input.userId }
    const repeat = await repeatOf(tx, keys)
    if (repeat) return repeat
    if (locked.status !== 'running') return { kind: 'not_steerable', status: locked.status }
    // Deliberately before the insert and before anything logs the content: the
    // same structural scanner and containment boundary as a chat send.
    if (detectSecrets(input.content).length > 0) return { kind: 'credential' }

    // ON CONFLICT DO NOTHING: a concurrent send of the same key waits for the
    // first to commit and then finds its row, rather than aborting this one.
    const inserted = await tx.runSteeringInput.createMany({
      data: [{ ...keys, content: input.content }],
      skipDuplicates: true,
    })
    if (inserted.count === 0) return (await repeatOf(tx, keys)) ?? { kind: 'id_conflict' }
    const row = await tx.runSteeringInput.findUniqueOrThrow({ where: { id: input.id }, select: STEERING_INPUT_SELECT })
    return { kind: 'created', input: toSteeringInputView(row) }
  })
}
