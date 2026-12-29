import { randomUUID } from 'node:crypto'
import { lockT3PhysicalThread, lockT3WriterRows } from '@nessie/executor-manage'
import type { Prisma } from '@prisma/client'
import { hasDevTicketLaunchTool } from './dev-thread-authority.js'
import type { Discovery } from './dev-ticket-import.js'
import { verifiedTicketMerge } from './dev-ticket-linked-pulls.js'
import type { publisher } from './dev-ticket-pull-request.js'
import { dispatchRetirement, retirementStep, retirementSteps } from './dev-ticket-retirement-step.js'
import { transferCandidate, transferChanged, transferRequests,
  type TransferCandidate } from './dev-ticket-transfer-proof.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

type Tx = Prisma.TransactionClient
type Attempt = NonNullable<TransferCandidate['saved']>
const options = { timeout: 30_000 }
const needsDecision = 'Read transfers:true again. A prior step may have been reversed. Do not repeat it.'

function plan(c: TransferCandidate) {
  const { saved, page: { thread } } = c
  const restoreArchive = saved?.restoreArchive ?? thread.archived
  const step = retirementStep(thread, restoreArchive)
  if (saved && (saved.sha !== c.target.sha || !restoreArchive && thread.archived && !thread.settled
    || step && (saved.step === 'confirmed' || retirementSteps.indexOf(step) <= retirementSteps.indexOf(saved.step)))) {
    throw new Error(needsDecision)
  }
  return { step, restoreArchive }
}

async function checkMerge(c: TransferCandidate, deps: Discovery, host: typeof publisher) {
  const receipt = await verifiedTicketMerge(c.writer, c.pulls, await host(deps.route), c.target.head)
  if (receipt.mergeCommit !== c.target.sha) throw transferChanged()
}

// Do not expose a thread address, usage receipt, private messages or credentials.
// A currently authorized history entry locates the original; it never grants control.
export async function inspectTransfers(ctx: BuiltinToolRuntimeContext, deps: Discovery, host: typeof publisher) {
  const transfers = []
  let incomplete = false
  for (const { requestKey } of await transferRequests(deps.db, deps.writer)) {
    try {
      const candidate = await transferCandidate(deps.db, ctx, deps, requestKey)
      await checkMerge(candidate, deps, host)
      const { saved, transferRef, page: { thread } } = candidate
      const { step } = plan(candidate)
      const confirmed = !step && saved?.step === 'confirmed'
      transfers.push({ transferRef, archived: thread.archived, settled: thread.settled, confirmed,
        ...(confirmed ? { confirmedAt: saved.confirmedAt } : {}) })
    } catch {
      incomplete = true
    }
  }
  return { sessionId: deps.writer.id, transfers, incomplete,
    ...(incomplete ? { notice: 'Could not verify every source. Check the merge, destination settlement, access '
      + 'and remaining work. Keep the ticket in Review.' } : {}) }
}

async function locked(tx: Tx, ctx: BuiltinToolRuntimeContext, deps: Discovery, c: TransferCandidate) {
  for (const threadId of [...new Set([c.physical.threadId, c.link.threadId!])].sort()) {
    await lockT3PhysicalThread(tx, threadId)
  }
  for (const id of [...new Set([c.physical.registrationId, c.link.environmentId])].sort()) {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${id}::uuid FOR SHARE`
  }
  await lockT3WriterRows(tx, [c.writer])
  await tx.$queryRaw`SELECT id FROM dev_thread_links WHERE id = ${c.link.id}::uuid FOR UPDATE`
  const fresh = await transferCandidate(tx, ctx, deps, c.requestKey, c.page.thread.projectId)
  if (fresh.key !== c.key || fresh.snapshot !== c.snapshot) throw transferChanged()
  return fresh
}

// Guard each step with the exact previous reservation. A different source's
// reservation in the same writer must survive this update and any rollback.
async function save(tx: Tx, c: TransferCandidate, next?: Attempt) {
  const previous = JSON.stringify(c.saved ?? null)
  const json = JSON.stringify(next ? { [c.requestKey]: next } : {})
  const count = await tx.$executeRaw`UPDATE dev_ticket_writers
    SET intent = jsonb_set(intent, '{transferSettlements}',
      (COALESCE(intent->'transferSettlements', '{}'::jsonb) - ${c.requestKey}::text) || ${json}::jsonb)
    WHERE id = ${c.writer.id}::uuid
      AND COALESCE(intent->'transferSettlements'->${c.requestKey}::text, 'null'::jsonb) = ${previous}::jsonb`
  if (count !== 1) throw transferChanged()
}

export async function settleTransfer(ctx: BuiltinToolRuntimeContext, deps: Discovery, ref: string,
  host: typeof publisher) {
  if (!hasDevTicketLaunchTool(ctx.resolvedBuiltinToolIds)
    || !ctx.resolvedBuiltinToolIds?.has('dev_thread_organize')) throw transferChanged()
  const { db, writer } = deps
  const matches: TransferCandidate[] = []
  for (const { requestKey } of await transferRequests(db, writer)) {
    const c = await transferCandidate(db, ctx, deps, requestKey).catch(() => null)
    if (c?.transferRef === ref) matches.push(c)
  }
  const [first] = matches
  if (matches.length !== 1 || !first) throw transferChanged()
  for (let i = 0; i <= retirementSteps.length; i++) {
    const c = i === 0 ? first : await transferCandidate(db, ctx, deps, first.requestKey)
    if (c.key !== first.key || (i > 0 && !c.saved)) throw transferChanged()
    const { step, restoreArchive } = plan(c)
    if (step) await c.client.prepareOrganize({ action: step })
    await checkMerge(c, deps, host)
    if (!step) {
      return db.$transaction(async tx => {
        const fresh = await locked(tx, ctx, deps, c)
        if (fresh.saved?.id !== c.saved?.id) throw transferChanged()
        const confirmedAt = fresh.saved?.confirmedAt ?? new Date().toISOString()
        if (fresh.saved?.step !== 'confirmed') await save(tx, fresh, {
          id: randomUUID(), key: c.key, step: 'confirmed', restoreArchive, sha: c.target.sha, confirmedAt,
        })
        return { sessionId: writer.id, action: 'settle', transferRef: fresh.transferRef,
          settled: true, archived: fresh.page.thread.archived, confirmedAt }
      }, options)
    }
    if (i === retirementSteps.length) throw transferChanged()
    const reserved = { id: randomUUID(), key: c.key, step, restoreArchive, sha: c.target.sha }
    await db.$transaction(async tx => {
      const fresh = await locked(tx, ctx, deps, c)
      if (fresh.saved?.id !== c.saved?.id) throw transferChanged()
      await save(tx, fresh, reserved)
    }, options)
    await dispatchRetirement(db, step, async tx => {
      const fresh = await locked(tx, ctx, deps, c)
      if (fresh.saved?.id !== reserved.id) throw transferChanged()
      const { threadId, projectId } = fresh.page.thread
      return { client: fresh.client, page: fresh.page,
        link: { ...fresh.link, threadId, remoteProjectId: projectId } }
    }, () => save(db, { ...c, saved: reserved }, c.saved))
  }
  throw transferChanged()
}
