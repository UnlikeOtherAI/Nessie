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

// Bind the cleanup, never the right to send a turn, to one physical copy and
// its replacement. Only lifecycle flags and the update time may advance.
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
    writer.id, writer.intent.grant, identity(t), pullLinks(t)])
}

// T3 refuses settle on archives. Persist the decision before exposing the
// session. A lost reply or process restart resumes from observed state, never
// the last command sent. Each operation gets a fresh locked authority check.
export async function settleArchived(db: PrismaClient, client: DevT3Client, prior: Guard,
  request: Request, locked: (tx: Tx) => Promise<Guard>) {
  const key = await retirementKey(db, prior)
  const initial = prior.retired.intent.archiveRetirement
  if (initial ? initial.key !== key : !prior.page.thread.archived) throw changed()
  let sent: Step | undefined
  let armed = Boolean(initial)
  // Reserve once, make at most three transitions and confirm the final pair.
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt === 0 || sent === 'unarchive' || sent === 'settle') {
      await verifyRetiredPulls(prior.retired, prior.page.thread.pullRequests ?? [], request)
    }
    const result: { observedAt?: string; sent?: Step } = await db.$transaction(async tx => {
      const state = await locked(tx)
      const { retired, link, page } = state
      const { archived, settled } = page.thread
      const saved = retired.intent.archiveRetirement
      if (key !== await retirementKey(tx, state) || (saved && saved.key !== key)) throw changed()
      if (archived && settled) {
        const { snapshot } = observeDevThread(saved ? { remoteProjectId: link.remoteProjectId } : link, page)
        await tx.devThreadLink.update({ where: { id: link.id }, data: { ...snapshot, title: link.title } })
        if (saved) await tx.$executeRaw`UPDATE dev_ticket_writers SET intent = intent - 'archiveRetirement'
          WHERE id = ${link.id}::uuid`
        return { observedAt: snapshot.lastCheckedAt.toISOString() }
      }
      const step: Step = archived ? 'unarchive' : settled ? 'archive' : 'settle'
      if (prior.page.thread.settled && !settled || armed && !saved || !saved && !archived
        || (saved && steps.indexOf(saved.step) > steps.indexOf(step))
        || (sent && steps.indexOf(sent) >= steps.indexOf(step))) throw changed()
      if (saved?.step !== step) {
        const pin = JSON.stringify({ archiveRetirement: { key, step } })
        await tx.$executeRaw`UPDATE dev_ticket_writers SET intent = intent || ${pin}::jsonb
          WHERE id = ${link.id}::uuid`
      }
      if (!saved) return {}
      const failure = await applyDevT3Organize(client, { action: step }, page, link)
      if (failure && failure !== 'unknown') throw new Error(t3OrganizeFailureText({ ok: false, code: failure }))
      return { sent: step }
    }, { timeout: 30_000 })
    if (result.observedAt) return { sessionId: prior.link.id, action: 'settle' as const,
      observedAt: result.observedAt, settled: true, archived: true }
    armed = true
    sent = result.sent
  }
  throw changed()
}
