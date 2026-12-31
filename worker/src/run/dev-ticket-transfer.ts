import { randomUUID } from 'node:crypto'
import { lockT3PhysicalThread, lockT3WriterRows, t3OrganizeFailureText } from '@nessie/executor-manage'
import type { Prisma } from '@prisma/client'
import { hasDevTicketLaunchTool } from './dev-thread-authority.js'
import type { Discovery } from './dev-ticket-import.js'
import { verifiedTicketMerge } from './dev-ticket-linked-pulls.js'
import type { publisher } from './dev-ticket-pull-request.js'
import { dispatchRetirement, retirementStep, retirementSteps,
  type RetirementStep } from './dev-ticket-retirement-step.js'
import { proveTransfers, transferChanged,
  type TransferCandidate } from './dev-ticket-transfer-proof.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

type Tx = Prisma.TransactionClient
type Attempt = NonNullable<TransferCandidate['saved']>
const txOptions = (count: number) => ({ timeout: Math.min(120_000, 30_000 + Math.max(0, count - 1) * 10_000) })
const needsDecision = 'Read transfers:true again. A prior step may have been reversed. Do not repeat it.'

type UnconfirmedStep = { requestKey: string; step: RetirementStep }

function plan(c: TransferCandidate, unconfirmed?: UnconfirmedStep) {
  const { saved, page: { thread } } = c
  const restoreArchive = saved?.restoreArchive ?? thread.archived
  const step = retirementStep(thread, restoreArchive)
  if (saved && (saved.sha !== c.target.sha || !restoreArchive && thread.archived && !thread.settled
    || step && (saved.step === 'confirmed' || retirementSteps.indexOf(step) <= retirementSteps.indexOf(saved.step)))) {
    if (unconfirmed && c.requestKey === unconfirmed.requestKey && saved.sha === c.target.sha
      && saved.step === unconfirmed.step && step === unconfirmed.step
      && (restoreArchive || !thread.archived || thread.settled)) {
      throw new Error(t3OrganizeFailureText({ ok: false, code: 'unknown' }))
    }
    throw new Error(needsDecision)
  }
  return { step, restoreArchive }
}

async function checkedSources(ctx: BuiltinToolRuntimeContext, deps: Discovery, host: typeof publisher,
  unconfirmed?: UnconfirmedStep) {
  const candidates = await proveTransfers(deps.db, ctx, deps)
  const first = candidates[0]
  if (!first) return candidates
  for (const c of candidates) {
    plan(c, unconfirmed)
    if (c.target.head !== first.target.head || c.target.sha !== first.target.sha) throw transferChanged()
  }
  // Every proof includes the destination links. Count a repeated link once,
  // but never collapse two different reported states for the same URL.
  const links = new Map(candidates.flatMap(c => c.pulls).map(p => [JSON.stringify([p.url, p.state]), p]))
  const receipt = await verifiedTicketMerge(first.writer, [...links.values()],
    await host(deps.route), first.target.head)
  if (receipt.mergeCommit !== first.target.sha) throw transferChanged()
  return candidates
}

// Do not expose a thread address, usage receipt, private messages or credentials.
// A currently authorized history entry locates the original; it never grants control.
export async function inspectTransfers(ctx: BuiltinToolRuntimeContext, deps: Discovery, host: typeof publisher) {
  try {
    const candidates = await checkedSources(ctx, deps, host)
    const transfers = candidates.map(candidate => {
      const { saved, transferRef, page: { thread } } = candidate
      const confirmed = !plan(candidate).step && saved?.step === 'confirmed'
      return { transferRef, archived: thread.archived, settled: thread.settled, confirmed,
        ...(confirmed ? { confirmedAt: saved.confirmedAt } : {}) }
    })
    return { sessionId: deps.writer.id, transfers, incomplete: false }
  } catch {
    return { sessionId: deps.writer.id, transfers: [], incomplete: true,
      notice: 'Could not verify every source. Check the merge, destination settlement, access '
        + 'and remaining work. Keep the ticket in Review.' }
  }
}

async function locked(tx: Tx, ctx: BuiltinToolRuntimeContext, deps: Discovery, c: TransferCandidate,
  sources: TransferCandidate[]) {
  const threads = new Set([c.link.threadId!, ...sources.map(source => source.physical.threadId)])
  const registrations = new Set([c.link.environmentId, ...sources.map(source => source.physical.registrationId)])
  for (const threadId of [...threads].sort()) await lockT3PhysicalThread(tx, threadId)
  for (const id of [...registrations].sort()) {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${id}::uuid FOR SHARE`
  }
  await lockT3WriterRows(tx, [c.writer])
  await tx.$queryRaw`SELECT id FROM dev_thread_links WHERE id = ${c.link.id}::uuid FOR UPDATE`
  const current = await proveTransfers(tx, ctx, deps, sources)
  for (const other of current) {
    if (other.requestKey !== c.requestKey) plan(other)
  }
  const fresh = current.find(source => source.requestKey === c.requestKey)
  if (!fresh) throw transferChanged()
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
  let sources = await checkedSources(ctx, deps, host)
  const matches = sources.filter(c => c.transferRef === ref)
  const [first] = matches
  if (matches.length !== 1 || !first) throw transferChanged()
  let unconfirmed: UnconfirmedStep | undefined
  for (let i = 0; i <= retirementSteps.length; i++) {
    if (i) sources = await checkedSources(ctx, deps, host, unconfirmed)
    unconfirmed = undefined
    const c = sources.find(row => row.requestKey === first.requestKey)
    if (!c) throw transferChanged()
    if (c.key !== first.key || (i > 0 && !c.saved)) throw transferChanged()
    const { step, restoreArchive } = plan(c)
    if (step) await c.client.prepareOrganize({ action: step })
    if (!step) {
      return db.$transaction(async tx => {
        const fresh = await locked(tx, ctx, deps, c, sources)
        if (fresh.saved?.id !== c.saved?.id) throw transferChanged()
        const confirmedAt = fresh.saved?.confirmedAt ?? new Date().toISOString()
        if (fresh.saved?.step !== 'confirmed') await save(tx, fresh, {
          id: randomUUID(), key: c.key, step: 'confirmed', restoreArchive, sha: c.target.sha, confirmedAt,
        })
        return { sessionId: writer.id, action: 'settle', transferRef: fresh.transferRef,
          settled: true, archived: fresh.page.thread.archived, confirmedAt }
      }, txOptions(sources.length))
    }
    if (i === retirementSteps.length) throw transferChanged()
    const reserved = { id: randomUUID(), key: c.key, step, restoreArchive, sha: c.target.sha }
    await db.$transaction(async tx => {
      const fresh = await locked(tx, ctx, deps, c, sources)
      if (fresh.saved?.id !== c.saved?.id) throw transferChanged()
      await save(tx, fresh, reserved)
    }, txOptions(sources.length))
    const outcome = await dispatchRetirement(db, step, async tx => {
      const fresh = await locked(tx, ctx, deps, c, sources)
      if (fresh.saved?.id !== reserved.id) throw transferChanged()
      const { threadId, projectId } = fresh.page.thread
      return { client: fresh.client, page: fresh.page,
        link: { ...fresh.link, threadId, remoteProjectId: projectId } }
    }, () => save(db, { ...c, saved: reserved }, c.saved), txOptions(sources.length).timeout)
    unconfirmed = outcome === 'unknown' ? { requestKey: c.requestKey, step } : undefined
  }
  throw transferChanged()
}
