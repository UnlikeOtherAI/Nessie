import { physicalT3OrganizePolicy } from '@nessie/executor-manage'
import { observeDevThread, t3TurnBusy, type DevT3Client } from '@nessie/mcp-manage'
import { authorizeDevThread, hasDevTicketLaunchTool } from './dev-thread-authority.js'
import { handoffTarget, rebindTicketSession } from './dev-ticket-handoff.js'
import { confirmImport, discoverImports, selectImport, type Discovery } from './dev-ticket-import.js'
import { identity, idlePage, importReference, pendingRun, pullLinks, type Page } from './dev-ticket-import-proof.js'
import { findTicketMerge, verifiedTicketMerge } from './dev-ticket-linked-pulls.js'
import { publisher } from './dev-ticket-pull-request.js'
import { canRecordMerge, storeVerifiedMerge } from './dev-ticket-record-merge.js'
import { digest } from './dev-ticket-workspace.js'
import { writerPullRequestUrl } from './repository-feedback-changes.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const denied = () => new Error('Recheck the confirmed T3 move, settled destination and merged PR. Do not resend.')

// A missing run list cannot rule out a queued turn. Require the recorded
// latest run as well as the idle header before reporting either end idle.
const observedRun = (page: Page) => page.thread.activeRunId === null
  && page.recentRuns?.some(run => run.runId === page.thread.latestRunId && run.startedAt)

// The send was overtaken by a move. T3 already settled the destination before
// Nessie could follow it. Only the ticket agent can confirm the original's
// retirement. Preserve delivery as unknown and never reopen or send to either end.
export async function recordSettledMove(ctx: BuiltinToolRuntimeContext, deps: Discovery, client: DevT3Client,
  input: { pullRequestUrl: string; head: string; settlementRef?: string } | null, host = publisher) {
  const { writer, link, db, triggerId, readRoutes, encryption, ownerUserId } = deps
  const { pendingTurn, taskId, workId } = writer
  const threadId = link.threadId
  if (!pendingTurn || !writer.lastRunId || writer.prNumber || writer.publication || writer.workUnitId
    || !threadId || !triggerId || link.role !== 'implementer' || !hasDevTicketLaunchTool(ctx.resolvedBuiltinToolIds)
    || !ctx.resolvedBuiltinToolIds?.has('dev_thread_organize')
    || await canRecordMerge(db, writer) !== triggerId) throw denied()
  const readOrigin = () => client.read(threadId, { limit: 1 }, 50, 4000)
  const origin = await readOrigin()
  const move = origin.thread.movedTo
  if (!move) throw denied()
  const c = selectImport(await discoverImports(deps, move))
  if (!c || !idlePage(c.page) || !c.page.thread.settled || !c.page.thread.settledAt) throw denied()
  const { source, page, env } = c
  const checkSource = (current: Page) => {
    const t = current.thread
    if (identity(t) !== identity(source) || pullLinks(t) !== pullLinks(source)
      || t.readOnly || t.parentThreadId || t.snoozed || !observedRun(current) || t3TurnBusy(t) || pendingRun(current)
      || t.latestRunId !== writer.lastRunId || t.archived !== source.archived
      || !['idle', 'completed'].includes(t.status)) throw denied()
  }
  const checkDestination = (latest: Page) => {
    if (!observedRun(latest) || !idlePage(latest) || !latest.thread.settled
      || latest.thread.settledAt !== page.thread.settledAt
      || identity(latest.thread) !== identity(page.thread) || pullLinks(latest.thread) !== pullLinks(page.thread)) {
      throw denied()
    }
  }
  const checkBeforeSettlement = async () => {
    const last = await readOrigin()
    checkSource(last)
    if (last.thread.settled !== source.settled || last.thread.settledAt !== source.settledAt) throw denied()
  }
  checkSource(origin)
  const authorize = async () => {
    for (const id of [link.environmentId, env.id]) {
      const auth = await authorizeDevThread(ctx, id, taskId)
      if (auth.workId !== workId || auth.teamId !== writer.teamId || auth.projectId !== writer.projectId
        || auth.triggerId !== triggerId) throw denied()
    }
  }
  await authorize()
  const links = [...source.pullRequests ?? [], ...page.thread.pullRequests ?? []]
  if (!page.thread.pullRequests?.length) throw denied()
  const request = await host(c.route)
  // Refresh both ends after the forge checks. Report only the facts needed
  // for the ticket agent's decision. A preview never accepts the pending send.
  const activity = async () => {
    checkDestination(await confirmImport(db, deps, c, false))
    await checkBeforeSettlement()
    await authorize()
    if (await canRecordMerge(db, writer) !== triggerId) throw denied()
    return { originalIdle: true, originalSettled: source.settled, destinationIdle: true, destinationSettled: true,
      openBranchPullRequests: 0, pendingSend: true, delivery: 'unknown' } as const
  }
  if (!input) {
    const found = await findTicketMerge(writer, links, request)
    return { sessionId: writer.id, candidates: [], incomplete: false, ...await activity(),
      merged: true, head: found.snapshot.head,
      pullRequestUrl: writerPullRequestUrl({ ...writer, prNumber: found.number }),
      notice: 'The move overtook an unconfirmed send. Verify the merged work. Use dev_thread_publish with '
        + 'sessionId, merged:true, pullRequestUrl and head. Do not resend or replace the writer.' }
  }
  const verify = () => verifiedTicketMerge(writer, links, request, input.head)
  const verified = await verify()
  const { number, mergeCommit, liveName } = verified
  const url = writerPullRequestUrl({ ...writer, prNumber: number })
  const live = 'https://' + writer.intent.repository.host + '/' + liveName + '/pull/' + number
  if (![url, live].some(u => u.toLowerCase() === input.pullRequestUrl.toLowerCase())) throw denied()
  const decision = digest(['settled-move:1', writer.id, workId, writer.assignmentRevision, writer.generation,
    pendingTurn, writer.intent.grant, writer.intent.policy, link.credentialDigest, c.token, page.thread.settledAt,
    source.settled, source.settledAt ?? null, pullLinks(source), pullLinks(page.thread),
    number, input.head, mergeCommit])
  const settlementRef = importReference(decision)
  if (!input.settlementRef) return { sessionId: writer.id, number, head: input.head, mergeCommit, settlementRef,
    state: 'merged', recorded: false, published: false, reviewCarried: false, ...await activity(),
    notice: 'T3 reports no active or queued turn, request, wait or background work on either end. '
      + 'The destination is settled. No PR is open on the branch. Check the merge against the ticket and any holds. '
      + 'If no session work remains, repeat with this settlementRef. Delivery stays unknown. Never resend.' }
  await authorize()
  if (input.settlementRef !== settlementRef) throw denied()
  if (!source.settled) await client.prepareOrganize({ action: 'settle' })
  await rebindTicketSession(db, writer, link, readRoutes, encryption, ownerUserId, {
    ...handoffTarget(c, encryption), supersede: pendingTurn, state: 'closed',
    verify: async tx => {
      const policy = await physicalT3OrganizePolicy(tx, { threadId, registrationId: link.environmentId,
        executorId: writer.machineId }, { lock: true, retiringWriterId: writer.id })
      if (policy.holds.length || policy.links.length !== 1 || policy.links[0]?.id !== writer.id
        || !await tx.run.count({ where: { id: ctx.run.id, status: 'running', cancelRequestedAt: null,
          agentId: writer.agentId, ticketWorkId: workId, triggerId } })
        || await canRecordMerge(tx, writer) !== triggerId) throw denied()
      const check = await verify()
      if (check.number !== number || check.mergeCommit !== mergeCommit) throw denied()
      await confirmImport(tx, deps, c, 'settledMove')
    },
    recordSettledMove: async (tx, current, fresh) => {
      // All local checks and writes share the rebind transaction. Neither
      // destination nor origin can become an unreserved second writer.
      await storeVerifiedMerge(tx, current, url, verified)
      const readDestination = () => c.client.read(page.thread.threadId, { limit: 1 }, 50, 4000)
      checkDestination(await readDestination())
      await checkBeforeSettlement()
      if (await canRecordMerge(tx, current) !== triggerId) throw denied()
      if (!source.settled) await client.organizeThread(threadId, { action: 'settle' }).catch(() => undefined)
      const observed = await readOrigin()
      checkSource(observed)
      if (!observed.thread.settled) throw denied()
      checkDestination(await readDestination())
      const saved = await tx.devTicketTurn.updateMany({ where: { writerId: writer.id, requestKey: pendingTurn,
        runId: 'superseded:' + pendingTurn }, data: { receipt: { supersededByMove: true, delivery: 'unknown',
          originalSettled: true, decision, observedAt: new Date().toISOString() } } })
      if (saved.count !== 1) throw denied()
      // Both ends were just observed under the reservation locks. Publish the
      // receipt and retire this turn together. A closed link on its own would
      // let the ordinary poll wake or interrupt the moved writer.
      if (await tx.$executeRaw`UPDATE dev_ticket_writers SET
          feedback_state = feedback_state || jsonb_build_object('settledMerge', ${mergeCommit}::text),
          intent = intent || jsonb_build_object('settledMoveAt', ${page.thread.settledAt}::text),
          last_wake = last_run_id, withdrawn_at = now(), checked_at = NULL
        WHERE id = ${writer.id}::uuid AND withdrawn_at IS NULL AND released_at IS NULL
          AND session_id = ${page.thread.threadId} AND last_run_id = ${current.lastRunId}
          AND pending_turn IS NULL AND feedback_state->>'mergeWake' = ${mergeCommit}` !== 1) throw denied()
      await tx.devThreadLink.update({ where: { id: fresh.id },
        data: { organizeState: observeDevThread(fresh, page).snapshot.organizeState } })
    },
  })
  return { sessionId: writer.id, recorded: true, originalSettled: true, delivery: 'unknown', state: 'merged',
    number, head: input.head, mergeCommit, published: false, reviewCarried: false,
    notice: 'T3 confirmed both settlements. Verify the final merge receipt, tests, review and ticket Evals.' }
}
