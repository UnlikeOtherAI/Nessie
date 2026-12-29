import type { PrismaClient } from '@prisma/client'
import type { DevT3Client } from '@nessie/mcp-manage'
import { z } from 'zod'
import { threadEvidence, type TicketWriter } from '../run/dev-ticket-writer.js'

type Page = Awaited<ReturnType<DevT3Client['read']>>
const continuation = z.object({ continued: z.literal(true) }).strict()

// Old workers could see only the tail of a resumed writer. Recover individual
// delegation edges, never a turn's audience. Require a visible checkpoint,
// consecutive started runs and every local position through the continuation.
// A fresh, exact delegation lookup and a direct child in this project are
// still required by priorTicketChildren.
export async function continuationDelegations(db: PrismaClient, client: DevT3Client, writer: TicketWriter,
  page: Page, visible: ReadonlySet<string>) {
  const { thread, recentRuns: runs } = page
  if (!runs?.length || writer.workUnitId || writer.pendingTurn || writer.intent.resumedRun
    || writer.releasedAt || writer.withdrawnAt || thread.movedTo || thread.readOnly || thread.archived
    || thread.settled || (thread.activeRunId && thread.activeRunId !== writer.lastRunId)
    || !writer.lastRunId || writer.lastRunId !== thread.latestRunId || writer.lastRunId !== runs[0]?.runId) return
  const first = runs.findIndex(run => !visible.has(run.runId))
  if (first < 0) return
  const anchor = runs.findIndex((run, i) => i > first && visible.has(run.runId))
  if (anchor < 0) return
  const interval = runs.slice(first, anchor + 1).reverse()
  if (new Set(runs.map(run => run.runId)).size !== runs.length) return
  if (interval.some((run, i) => !run.startedAt || run.ordinal === undefined
    || (i > 0 && run.ordinal - 1 !== interval[i - 1]?.ordinal)
    || (run.runId !== thread.activeRunId && run.status !== 'completed'))) return
  const origin = interval[0]!
  const target = interval.at(-1)!
  const receipts = await db.devTicketTurn.findMany({ where: { writerId: writer.id,
    runId: { in: interval.slice(1).map(run => run.runId) } }, select: { runId: true, receipt: true } })
  if (!receipts.some(row => row.runId === target.runId)
    || receipts.some(row => !continuation.safeParse(row.receipt).success)) return

  const found = new Map<string, { runId: string; node: string }>()
  const empty: typeof found = new Map()
  const history = await client.read(thread.threadId, { limit: 1000, beforePosition: Number.MAX_SAFE_INTEGER,
    untilRunId: origin.runId }, 50)
  threadEvidence(writer, history)
  const fresh = history.thread
  if (fresh.latestRunId !== thread.latestRunId || fresh.activeRunId !== thread.activeRunId
    || fresh.movedTo || fresh.readOnly || fresh.archived || fresh.settled || history.hasMore
    || runs.slice(0, anchor + 1).some((run, i) => {
      const other = history.recentRuns?.[i]
      return other?.runId !== run.runId || other.ordinal !== run.ordinal || other.startedAt !== run.startedAt
    })) return found

  const { items } = history
  const start = items.map(row => row.runId).lastIndexOf(origin.runId)
  if (start < 0 || items[start]!.type !== 'checkpoint' || history.nextPosition !== items.at(-1)?.position) return found
  let turn = 0
  for (let i = start + 1; i < items.length; i++) {
    const item = items[i]!
    const previous = items[i - 1]!
    if (item.position !== previous.position + 1 || !item.runId) return empty
    if (item.runId !== previous.runId) {
      if (previous.type !== 'checkpoint') return empty
      if (turn === interval.length - 1 && first > 0 && item.runId === runs[first - 1]!.runId) return found
      turn++
      if (item.type !== 'notification' || item.runId !== interval[turn]?.runId) return empty
    }
    if (item.type === 'user_message') return empty
    if (item.type === 'subagent' && item.subagentId) {
      if (found.has(item.itemId)) return empty
      found.set(item.itemId, { runId: item.runId, node: item.subagentId })
    }
  }
  return turn === interval.length - 1 ? found : empty
}
