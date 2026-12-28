import { randomUUID } from 'node:crypto'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { isTicketAudienceLineage, type DevT3Client } from '@nessie/mcp-manage'
import { z } from 'zod'
import { coordinationSession } from './dev-ticket-coordination.js'
import { digest } from './dev-ticket-workspace.js'
import { readWriter, threadEvidence, type TicketWriter } from './dev-ticket-writer.js'

type Page = Awaited<ReturnType<DevT3Client['read']>>
type Turn = { receipt: Prisma.JsonValue }
const receipt = z.object({
  audience: z.unknown().optional(), continued: z.boolean().optional(), repositoryFeedback: z.literal(true).optional(),
})
/** How far back the start of the later turns is looked for. */
const TAIL = 1000

const projectAudience = (turns: Turn[], projectId: string) => turns
  .map(turn => receipt.safeParse(turn.receipt).data?.audience)
  .find(value => isTicketAudienceLineage(value, projectId)) as Prisma.InputJsonValue | undefined

/** Whether the session is in a turn other than the one on record, with no message of Nessie's under way. */
export const sessionMovedOn = (writer: TicketWriter, thread: { latestRunId?: string | null }) =>
  !writer.pendingTurn && (thread.latestRunId ?? null) !== writer.lastRunId

/**
 * A session carries on without a message from Nessie: it wakes when its own
 * background work ends, and a person can write to it in T3 Code. It is still
 * the ticket's one session, so the record follows it to that turn. Otherwise
 * nobody could read, steer, review or publish it from the ticket again.
 *
 * What the later turn may show is decided per turn. One nobody wrote to goes
 * on from the turn before it and keeps that turn's audience. One somebody else
 * wrote to is recorded without an audience, so `ticketTimeline` keeps it out
 * of the project, and so is whatever carries on from it. The ticket agent can
 * still send the next message, and that turn has an audience of its own.
 *
 * A coordinated session and a workflow's writer answer to the exact turn they
 * asked for, so their records do not move.
 */
export async function followSession(db: PrismaClient, client: DevT3Client, writer: TicketWriter,
  link: Pick<DevThreadLink, 'projectId'>, page: Page): Promise<TicketWriter> {
  const { lastRunId, sessionId } = writer
  const latest = page.thread.latestRunId
  // A queued message may be cancelled or steered into the active turn.
  // Keep the original writer and its pending notices until that turn changes.
  if (page.thread.activeRunId ? page.thread.activeRunId !== latest
    : page.recentRuns?.some(run => run.runId === latest && !run.startedAt)) return writer
  if (!latest || !lastRunId || !sessionId || !sessionMovedOn(writer, page.thread) || writer.workUnitId
    || page.thread.movedTo || page.thread.archived || page.thread.settled
    || (await coordinationSession(db, writer))?.kind === 'session') return writer
  threadEvidence(writer, page)
  const turns = await db.devTicketTurn.findMany({ where: { writerId: writer.id },
    select: { runId: true, receipt: true } })
  const recorded = new Set(turns.map(turn => turn.runId))
  const { items } = await client.read(sessionId, { limit: TAIL, beforePosition: Number.MAX_SAFE_INTEGER }, 50)
  const order = new Set(items.flatMap(item => item.runId ?? []))
  if (!order.has(latest)) return writer
  const written = new Set(items.filter(item => item.type === 'user_message').map(item => item.runId))
  const rows: Prisma.DevTicketTurnCreateManyInput[] = []
  // Unknown until the page shows a recorded turn, so a start that is out of sight discloses nothing.
  let audience: Prisma.InputJsonValue | undefined
  for (const runId of order) {
    if (recorded.has(runId)) audience = projectAudience(turns.filter(turn => turn.runId === runId), link.projectId)
    else {
      if (written.has(runId)) audience = undefined
      rows.push({ writerId: writer.id, requestKey: randomUUID(), digest: digest({ runId }), runId,
        receipt: { continued: true, ...(audience ? { audience } : {}) } })
    }
  }
  await db.$transaction(async tx => {
    const moved = await tx.devTicketWriter.updateMany({ where: { id: writer.id, sessionId, lastRunId,
      pendingTurn: null, releasedAt: null, withdrawnAt: null }, data: { lastRunId: latest, observed: Prisma.DbNull } })
    if (moved.count) await tx.devTicketTurn.createMany({ data: rows })
  })
  return await readWriter(db, writer.id) ?? writer
}

export async function projectTurn(tx: Prisma.TransactionClient, writer: TicketWriter) {
  if (!writer.lastRunId) return false
  const turns = await tx.devTicketTurn.findMany({ where: { writerId: writer.id, runId: writer.lastRunId },
    select: { receipt: true } })
  return Boolean(projectAudience(turns, writer.projectId))
}

/** Said when the current turn is one Nessie does not show. */
export async function withheldTurn(db: Prisma.TransactionClient, writer: TicketWriter,
  link: Pick<DevThreadLink, 'projectId'>) {
  if (!writer.lastRunId) return null
  const turns = await db.devTicketTurn.findMany({ where: { writerId: writer.id, runId: writer.lastRunId },
    select: { receipt: true } })
  if (projectAudience(turns, link.projectId)) return null
  if (turns.some(turn => receipt.safeParse(turn.receipt).data?.repositoryFeedback)) {
    return 'Nessie delivered a PR update. Its reply is unavailable to this ticket. '
      + 'Check the PR and current tests. Do not retry the notice or request private messages.'
  }
  return turns.some(turn => receipt.safeParse(turn.receipt).data?.continued)
    ? 'Somebody wrote to this session in T3 Code. Nessie does not show the turn that followed. '
      + 'Verify the ticket against the published PR and checks. Never ask the writer to repeat private messages.'
    : null
}
