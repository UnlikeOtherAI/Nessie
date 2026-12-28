import { randomUUID } from 'node:crypto'
import { t3OrganizeFailureText } from '@nessie/executor-manage'
import { applyDevT3Organize, observeDevThread, t3TurnBusy, type DevT3Client } from '@nessie/mcp-manage'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import { supersededSession } from '../control/ticket-session-bindings.js'
import { identity, pendingRun, pullLinks, type Page } from './dev-ticket-import-proof.js'
import { verifyRetiredPulls } from './dev-ticket-linked-pulls.js'
import type { Request } from './dev-ticket-pull-request.js'
import { canRecordMerge } from './dev-ticket-record-merge.js'
import { digest } from './dev-ticket-workspace.js'
import type { TicketWriter } from './dev-ticket-writer.js'

type Tx = Prisma.TransactionClient
type Guard = { page: Page; link: DevThreadLink; retired: TicketWriter; writer: TicketWriter }
const steps = ['unarchive', 'settle', 'archive'] as const
type Step = typeof steps[number]
const changed = () => new Error('Check the superseded session, its replacement and outstanding work again.')

// Pin the original physical session and authority. A new eligible replacement
// can prove the same grant. T3 drops closed PR links when a thread reopens.
async function retirementKey(db: Tx, { retired: old, link, writer, page }: Guard) {
  const t = page.thread
  if (!old.releasedAt || !old.withdrawnAt || !old.lastRunId || old.lastRunId !== t.latestRunId
    || old.prNumber || old.pendingTurn || old.publication || old.intent.importWatch || old.workUnitId
    || t.threadId !== link.threadId || t.projectId !== link.remoteProjectId || t.parentThreadId
    || !old.worktree || t.worktreePath !== old.worktree || !old.branch || t.branch !== old.branch
    || t.pinned || t.snoozed || t.readOnly
    || t.movedTo || t3TurnBusy(t) || pendingRun(page) || !await supersededSession(db, old.id)
    || !await canRecordMerge(db, old)) throw changed()
  return digest(['archive-retirement:1', old.id, old.workId, old.assignmentRevision, old.generation,
    old.intent.grant, old.intent.policy, old.machineId, link.credentialDigest, link.environmentId, link.runId,
    writer.intent.grant, identity(t)])
}

type Attempt = NonNullable<TicketWriter['intent']['archiveRetirement']>
const options = { timeout: 30_000 }
const stage = ({ archived, settled }: Page['thread']): Step | undefined =>
  archived ? settled ? undefined : 'unarchive' : settled ? 'archive' : 'settle'

// Only a caller that never invoked T3 can release its own reservation. A lost
// response or a crash is ambiguous and must never undo an owner's reopen.
async function restore(db: PrismaClient, id: string, reserved: Attempt, previous: Attempt | undefined) {
  const saved = JSON.stringify(previous ? { archiveRetirement: previous } : {})
  await db.$executeRaw`UPDATE dev_ticket_writers
    SET intent = (intent - 'archiveRetirement') || ${saved}::jsonb
    WHERE id = ${id}::uuid AND intent->'archiveRetirement' = ${JSON.stringify(reserved)}::jsonb`
}

// After every committed reservation, only the caller that obtained it can
// issue the command. Compare live links within each step, never across steps.
export async function settleArchived(db: PrismaClient, client: DevT3Client, prior: Guard,
  request: Request, locked: (tx: Tx) => Promise<Guard>) {
  const key = await retirementKey(db, prior)
  const initial = prior.retired.intent.archiveRetirement
  if (initial ? initial.key !== key : !prior.page.thread.archived) throw changed()
  for (let i = 0; i <= steps.length; i++) {
    const current = i === 0 ? prior : await db.$transaction(locked, options)
    if (key !== await retirementKey(db, current)) throw changed()
    const { thread } = current.page
    const step = stage(thread)
    const links = pullLinks(thread)
    await verifyRetiredPulls(current.retired, thread.pullRequests ?? [], request)
    const verify = async (tx: Tx) => {
      const state = await locked(tx)
      const live = state.page.thread
      if (key !== await retirementKey(tx, state) || stage(live) !== step || links !== pullLinks(live)
        || (state.retired.intent.archiveRetirement?.key ?? key) !== key) throw changed()
      return state
    }
    if (!step) {
      // No action, just the receipt for the same physical session and run.
      return db.$transaction(async tx => {
        const { link, page, retired } = await verify(tx)
        const saved = retired.intent.archiveRetirement
        const { snapshot } = observeDevThread(saved
          ? { remoteProjectId: link.remoteProjectId, groupState: link.groupState } : link, page)
        await tx.devThreadLink.update({ where: { id: link.id }, data: { ...snapshot, title: link.title } })
        if (saved) await tx.$executeRaw`UPDATE dev_ticket_writers SET intent = intent - 'archiveRetirement'
          WHERE id = ${link.id}::uuid`
        return { sessionId: link.id, action: 'settle' as const, observedAt: snapshot.lastCheckedAt.toISOString(),
          settled: true, archived: true }
      }, options)
    }
    if (i === steps.length || (prior.page.thread.settled && !thread.settled)) throw changed()
    const reserved = { key, step, id: randomUUID() }
    const previous = await db.$transaction(async tx => {
      const { retired, link } = await verify(tx)
      const saved = retired.intent.archiveRetirement
      if (saved && steps.indexOf(saved.step) >= steps.indexOf(step)) {
        throw new Error('A prior retirement step may have been reversed. Leave it alone and check with the owner.')
      }
      if (!saved && (initial || i > 0 || step !== 'unarchive')) throw changed()
      const pin = JSON.stringify({ archiveRetirement: reserved })
      await tx.$executeRaw`UPDATE dev_ticket_writers SET intent = intent || ${pin}::jsonb
        WHERE id = ${link.id}::uuid`
      return saved
    }, options)
    let dispatched = false
    try {
      await db.$transaction(async tx => {
        const { retired, page, link } = await verify(tx)
        if (retired.intent.archiveRetirement?.id !== reserved.id) throw changed()
        dispatched = true
        const error = await applyDevT3Organize(client, { action: step }, page, link)
        if (error && error !== 'unknown') throw new Error(t3OrganizeFailureText({ ok: false, code: error }))
      }, options)
    } catch (error) {
      if (!dispatched) await restore(db, prior.link.id, reserved, previous)
      throw error
    }
  }
  throw changed()
}
