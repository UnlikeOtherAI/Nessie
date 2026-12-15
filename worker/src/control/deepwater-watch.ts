import { prepareDeepWaterSource } from './deepwater-source-authority.js'
import { captureWorkerRemoteFault } from '../instrument.js'
import type { Prisma } from '@prisma/client'
import {
  applyDeepWaterScopeResult,
  applyDeepWaterStatusRead,
  blockDeepWaterDelivery,
  failUnstartedDeepWaterBrief,
  holdDeepWaterScopeStartReplay,
  isDeepWaterActionJobLive,
  readDeepWaterBriefRun,
  needsDeepWaterSummary,
  retryDeepWaterWatchSoon,
  settleStaleDeepWaterAction,
  type DeepWaterBriefRun,
  type DeepWaterProjectionOutcome,
} from '@nessie/runtime'
import {
  LedgerResearchStatusDtoSchema,
  LedgerScopeResultSchema,
  deepWaterScopeStartLedgerArgs,
  type DeepWaterRunWatchJobPayload,
} from '@nessie/schemas'

import {
  callDeepWaterLedgerTool,
  deepWaterAgentOriginAttribution,
  deepWaterSystemAttribution,
  isTransientLedgerRefusal,
  reportMalformedLedgerResponse,
  type DeepWaterLedgerOutcome,
} from '../run/deepwater-ledger-call.js'
import { runDeepWaterTransaction } from './deepwater-announce.js'
import {
  failedKickoff,
  failedNotice,
  identityChangedOnAgentBriefNotice,
  identityChangedWhileRunningNotice,
} from './deepwater-copy.js'
import { deliverDeepWaterResearch, type DeepWaterDeliveryDeps } from './deepwater-delivery.js'
import { deepWaterTopicPreview, ensureDeepWaterResearchCard, postDeepWaterNotice } from './deepwater-messages.js'
import { handleDeepWaterTurnWake } from './deepwater-turn-wake.js'
import { saveDeepWaterSummary } from './deepwater-summary.js'
import { wakeDeepWaterAgent } from './deepwater-wake.js'

/**
 * One read of an open DeepWater run through Ledger (Water plan
 * amendments-fable F1), claimed by the watch sweep. A brief being agreed is
 * read with `research_scope_get`, a research with `research_status`; every
 * answer goes through the same projection the tool acks use, then the watch
 * does what the new state owes: wake the agent a settled turn belongs to, post
 * a card a launch still lacks, end an action whose job is gone, or deliver a
 * finished research. An agent's brief that never got a research id is found
 * by replaying its `research_scope_start` with the agent's own tool-call id.
 *
 * Every call is a cost-free control-plane read (contract §8). A transient
 * failure changes nothing: the claim already scheduled the next read.
 */

export type DeepWaterWatchDeps = DeepWaterDeliveryDeps

const log = (run: DeepWaterBriefRun, what: string): void => {
  console.info(`[deep-water] watch ${run.id}: ${what}`)
}

/**
 * Ledger's refusal or silence left nothing to do but read again later. A
 * definitive refusal, a malformed answer or a missing connector keeps the
 * claim's backoff; a failure that passes is tried again soon while the run
 * moves fast (`retryDeepWaterWatchSoon`). An identity outcome never gets here:
 * only the requester can fix it, so it blocks (`blockOnIdentity`).
 */
const retryLater = async (
  deps: DeepWaterWatchDeps,
  run: DeepWaterBriefRun,
  outcome: Exclude<DeepWaterLedgerOutcome, { outcome: 'ok' | 'identity' }>,
): Promise<void> => {
  if (outcome.outcome === 'refused' && !isTransientLedgerRefusal(outcome.error)) {
    console.error(`[deep-water] watch ${run.id}: Ledger refused the read (${outcome.error.code})`)
    return
  }
  if (outcome.outcome === 'malformed') {
    reportMalformedLedgerResponse()
    console.error(`[deep-water] watch ${run.id}: ${outcome.reason}`)
    return
  }
  if (outcome.outcome === 'connector_missing') {
    // The team's connector is paused or gone while the run is open; the read
    // waits for it rather than guessing another route to Ledger.
    console.warn(`[deep-water] watch ${run.id}: the team's DeepWater connector is not active`)
    return
  }
  const soon = await deps.prisma.$transaction((tx) => retryDeepWaterWatchSoon(tx, {
    organizationId: run.organizationId,
    runId: run.id,
    reconcileSeq: run.reconcileSeq,
  }))
  log(run, `read deferred (${outcome.outcome})${soon ? '; reading again within 30 s' : ''}`)
}

/**
 * The requester's captured identity no longer resolves (F4). The block stops
 * the watch until their Retry renews it — or, on their own brief, their next
 * action there. A person's own brief says "Sign in again" in its dialog, from
 * the run itself, so it needs no notice. Everyone else is told once
 * (`identity_changed`), because nothing else would tell them: an agent's brief
 * — being agreed, or opened and not yet confirmed — waits on a person who
 * cannot edit it and an agent that is never woken again, and a launched
 * research is still running — never told as finished, nor as one waiting to be
 * saved.
 */
const blockOnIdentity = async (deps: DeepWaterWatchDeps, run: DeepWaterBriefRun): Promise<void> => {
  await runDeepWaterTransaction(deps, async (tx, announce) => {
    const blocked = await blockDeepWaterDelivery(tx, {
      organizationId: run.organizationId,
      runId: run.id,
      reason: 'requester_identity_changed',
    })
    if (!blocked) return
    announce.run(run)
    const brief = run.status === 'drafting' || run.status === 'queued'
    if (brief && run.originKind === 'person') return
    const topic = deepWaterTopicPreview(run)
    await postDeepWaterNotice(tx, announce, run, {
      kind: 'identity_changed',
      content: brief ? identityChangedOnAgentBriefNotice(topic) : identityChangedWhileRunningNotice(topic),
      alertKey: `deep-water-identity:${run.id}:${run.reconcileSeq}`,
    })
  })
}

/**
 * Apply one Ledger read in its own transaction, announcing the run when a
 * viewer would see the change.
 */
const applyRead = (
  deps: DeepWaterWatchDeps,
  apply: (tx: Prisma.TransactionClient) => Promise<DeepWaterProjectionOutcome>,
): Promise<DeepWaterProjectionOutcome> =>
  runDeepWaterTransaction(deps, async (tx, announce) => {
    const outcome = await apply(tx)
    if (outcome.applied && outcome.changed) announce.run(outcome.run)
    return outcome
  })

/** What an applied read owes, done in one transaction per effect. */
const followUp = async (deps: DeepWaterWatchDeps, run: DeepWaterBriefRun, applied: DeepWaterProjectionOutcome) => {
  if (!applied.applied) return
  const next = applied.run
  await runDeepWaterTransaction(deps, (tx, announce) =>
    handleDeepWaterTurnWake(tx, announce, next, deps.sourceAuthority?.prepared))
  if (applied.launched || next.status === 'running') {
    await runDeepWaterTransaction(deps, (tx, announce) => ensureDeepWaterResearchCard(tx, announce, {
      organizationId: next.organizationId,
      runId: next.id,
    }))
  }
  const action = next.scopeState?.pendingAction
  if (action && action.error === null && !await isDeepWaterActionJobLive(deps.prisma, next.id, action.actionId)) {
    const settled = await runDeepWaterTransaction(deps, async (tx, announce) => {
      const outcome = await settleStaleDeepWaterAction(tx, {
        organizationId: next.organizationId,
        runId: next.id,
        actionId: action.actionId,
      })
      if (outcome !== 'none' && outcome !== 'kept') announce.run(next)
      return outcome
    })
    if (settled !== 'none' && settled !== 'kept') log(run, `stale ${action.kind} action ${settled}`)
  }
  if (applied.ledgerTerminal) {
    const result = await deliverDeepWaterResearch(deps, {
      organizationId: next.organizationId,
      runId: next.id,
      terminal: applied.ledgerTerminal,
    })
    log(run, `delivery ${result}`)
  }
}

type Identity = NonNullable<DeepWaterBriefRun['uoaIdentity']>

const turnOpen = (run: DeepWaterBriefRun): boolean => {
  const turn = run.scopeState?.turn
  return turn != null && (turn.status === 'pending' || turn.status === 'dispatching')
}

/** The stored transcript is older than the stored brief, or there is no brief yet. */
const transcriptStale = (run: DeepWaterBriefRun): boolean => {
  const brief = run.scopeState?.brief
  return !brief || brief.messagesRevision === null || brief.messagesRevision < brief.revision
}

const readBrief = async (
  deps: DeepWaterWatchDeps,
  run: DeepWaterBriefRun,
  identity: Identity,
  connectorId: string,
) => {
  const read = async (includeTranscript: boolean, suffix: string) => {
    const answer = await callDeepWaterLedgerTool(deps, {
      organizationId: run.organizationId,
      connectorId,
      attribution: deepWaterSystemAttribution(run, { systemComponent: 'deep-water.delivery', identity }),
      toolCallId: `watch:${run.id}:${run.reconcileSeq}${suffix}`,
      toolName: 'research_scope_get',
      args: { id: run.externalRunId, include_transcript: includeTranscript },
    })
    if (answer.outcome === 'identity') {
      await blockOnIdentity(deps, run)
      return null
    }
    if (answer.outcome !== 'ok') {
      await retryLater(deps, run, answer)
      return null
    }
    const parsed = LedgerScopeResultSchema.safeParse(answer.structured)
    if (!parsed.success) {
      await retryLater(deps, run, { outcome: 'malformed', reason: 'research_scope_get answered outside the contract' })
      return null
    }
    return applyRead(deps, (tx) => applyDeepWaterScopeResult(tx, {
      organizationId: run.organizationId,
      runId: run.id,
      result: parsed.data,
    }))
  }
  // The transcript is read only when the brief may have moved (F1): while a
  // planner turn is open its reply is not written yet.
  const withTranscript = transcriptStale(run) && !turnOpen(run)
  const applied = await read(withTranscript, '')
  if (!applied) return
  await finishDeepWaterScopeProjection(deps, run, applied)
  // A read that found the planner's answer without its transcript fetches the
  // transcript at once, so the conversation never lags the brief.
  if (
    !withTranscript
    && applied.applied
    && applied.run.status === 'drafting'
    && transcriptStale(applied.run)
    && !turnOpen(applied.run)
  ) {
    const filled = await read(true, ':transcript')
    if (filled) await finishDeepWaterScopeProjection(deps, run, filled)
  }
}

const readResearch = async (
  deps: DeepWaterWatchDeps,
  run: DeepWaterBriefRun,
  identity: Identity,
  connectorId: string,
) => {
  const read = await callDeepWaterLedgerTool(deps, {
    organizationId: run.organizationId,
    connectorId,
    attribution: deepWaterSystemAttribution(run, { systemComponent: 'deep-water.delivery', identity }),
    toolCallId: `watch:${run.id}:${run.reconcileSeq}`,
    toolName: 'research_status',
    args: { id: run.externalRunId },
  })
  if (read.outcome === 'identity') return blockOnIdentity(deps, run)
  if (read.outcome !== 'ok') return retryLater(deps, run, read)
  const parsed = LedgerResearchStatusDtoSchema.safeParse(read.structured)
  if (!parsed.success) return retryLater(deps, run, { outcome: 'malformed', reason: 'research_status answered outside the contract' })
  const applied = await applyRead(deps, (tx) => applyDeepWaterStatusRead(tx, {
    organizationId: run.organizationId,
    runId: run.id,
    status: parsed.data,
  }))
  await finishDeepWaterStatusProjection(deps, run, applied)
}

/** Scope answers omit execution stages; recover those before delivering a launched research. */
export const finishDeepWaterScopeProjection = async (
  deps: DeepWaterWatchDeps,
  run: DeepWaterBriefRun,
  applied: DeepWaterProjectionOutcome,
): Promise<void> => {
  if (applied.applied && (applied.run.cancelledStatusPending
    || (applied.ledgerTerminal && applied.run.launchedAt !== null))) {
    const next = applied.run
    if (next.uoaIdentity && next.connectorId) {
      await readResearch(deps, next, next.uoaIdentity, next.connectorId)
    }
    return
  }
  await followUp(deps, run, applied)
}

/** A status answer owes the same verified summary and terminal delivery whether read by a watch or an action. */
export const finishDeepWaterStatusProjection = async (
  deps: DeepWaterWatchDeps,
  run: DeepWaterBriefRun,
  applied: DeepWaterProjectionOutcome,
): Promise<void> => {
  const scoped = await prepareDeepWaterSource(deps, run)
  if (!scoped) return
  deps = scoped
  // The persisted stage register rejects older reads. A stale summary_ready
  // flag must not bypass a verified summary that still owes its document.
  if (applied.applied && needsDeepWaterSummary(applied.run)) {
    const summary = await saveDeepWaterSummary(deps, applied.run)
    if (summary === 'identity') return blockOnIdentity(deps, applied.run)
    if (summary === 'blocked') return
    if (summary === 'retry' && needsDeepWaterSummary(applied.run)) {
      return retryLater(deps, applied.run, { outcome: 'unavailable', reason: 'Verified summary is not saved yet' })
    }
  }
  await followUp(deps, run, applied)
}

/**
 * An agent's `research_scope_start` whose result never came back: replay it
 * as that same call (the agent's Run, agent and provider tool-call id, and the
 * arguments built from the stored input exactly as the opening call was,
 * `deepWaterScopeStartLedgerArgs`), which Ledger answers with the one brief it
 * keyed to the call — or opens it now, which is what the agent asked for. A
 * definitive refusal ends the brief and tells the agent.
 *
 * `conflict` is not a refusal: it says Ledger already opened a brief for this
 * call, under other arguments. Failing the run would strand that live brief
 * with nobody watching it, and replaying it again would get the same answer,
 * so the run is held for the reap and the broken invariant is logged as the
 * error it is.
 */
const replayAgentScopeStart = async (
  deps: DeepWaterWatchDeps,
  run: DeepWaterBriefRun,
  identity: Identity,
  connectorId: string,
) => {
  const agentId = run.originAgentId
  const agent = agentId
    ? await deps.prisma.agent.findFirst({
        where: { id: agentId, organizationId: run.organizationId },
        select: { agentKind: true },
      })
    : null
  if (!agentId || !agent || !run.input || !run.originToolCallId) {
    return log(run, 'origin agent or call is gone; the reap will end it')
  }
  const read = await callDeepWaterLedgerTool(deps, {
    organizationId: run.organizationId,
    connectorId,
    attribution: deepWaterAgentOriginAttribution(run, { agentKind: agent.agentKind, identity }),
    toolCallId: run.originToolCallId,
    toolName: 'research_scope_start',
    args: deepWaterScopeStartLedgerArgs(run.input),
  })
  if (read.outcome === 'refused' && read.error.code === 'conflict') {
    await deps.prisma.$transaction((tx) => holdDeepWaterScopeStartReplay(tx, {
      organizationId: run.organizationId,
      runId: run.id,
      reconcileSeq: run.reconcileSeq,
    }))
    console.error(
      `[deep-water] watch ${run.id}: Ledger holds a brief for this scope start under other arguments; `
      + 'it cannot be attached, so the run is held for the reap and never replayed again',
    )
    return
  }
  if (read.outcome === 'refused' && !isTransientLedgerRefusal(read.error)) {
    const topic = deepWaterTopicPreview(run)
    const failureCode = read.error.code.replace(/[^a-z_]/g, '_').slice(0, 64) || 'start_rejected'
    await runDeepWaterTransaction(deps, async (tx, announce) => {
      const failed = await failUnstartedDeepWaterBrief(tx, {
        organizationId: run.organizationId,
        runId: run.id,
        failureCode,
        // An agent's brief has no person's action in flight; the agent hears it by the wake.
        actionErrorCode: 'rejected',
      })
      if (!failed) return
      announce.run(run)
      const wake = await wakeDeepWaterAgent(tx, run, {
        agentId,
        kind: 'failed',
        turnId: null,
        content: failedKickoff({ topic, failureCode }),
      }, deps.sourceAuthority?.prepared)
      if (wake.kind === 'unreachable') {
        await postDeepWaterNotice(tx, announce, run, { kind: 'failed', content: failedNotice({ topic, failureCode }) })
      }
    })
    return log(run, `scope start refused (${read.error.code})`)
  }
  // Replayed as the requester, so a changed sign-in stops it here too (F4):
  // blocked and told, and replayed again only once their Retry renews it. Past
  // the confirm window the reap ends it, in words that blame the sign-in.
  if (read.outcome === 'identity') return blockOnIdentity(deps, run)
  if (read.outcome !== 'ok') return retryLater(deps, run, read)
  const parsed = LedgerScopeResultSchema.safeParse(read.structured)
  if (!parsed.success) return retryLater(deps, run, { outcome: 'malformed', reason: 'research_scope_start answered outside the contract' })
  const applied = await runDeepWaterTransaction(deps, async (tx, announce) => {
    const outcome = await applyDeepWaterScopeResult(tx, {
      organizationId: run.organizationId,
      runId: run.id,
      result: parsed.data,
    })
    if (outcome.applied && outcome.changed) announce.run(outcome.run)
    // N1: the agent's research card is posted with the attach.
    if (outcome.applied && outcome.attached) {
      await ensureDeepWaterResearchCard(tx, announce, { organizationId: run.organizationId, runId: run.id })
    }
    return outcome
  })
  await finishDeepWaterScopeProjection(deps, run, applied)
}

/**
 * Read one open run and do what its new state owes. Shared by the watch job
 * and a person's retry of a blocked delivery; a blocked or legacy run is left
 * alone.
 */
const watchDeepWaterRunUnchecked = async (deps: DeepWaterWatchDeps, run: DeepWaterBriefRun): Promise<void> => {
  const scoped = await prepareDeepWaterSource(deps, run)
  if (!scoped) return
  deps = scoped
  if (!run.uoaIdentity || run.deliveryBlockedReason) return
  if (!run.connectorId) {
    // A brief is bound to its connector at creation and a disable waits for
    // it, so this is a broken invariant, not a state to work around.
    console.error(`[deep-water] watch ${run.id}: the run has lost its connector`)
    return
  }
  if (run.externalRunId === null) {
    if (run.status === 'queued' && run.originKind === 'agent') {
      await replayAgentScopeStart(deps, run, run.uoaIdentity, run.connectorId)
    }
    return
  }
  if (run.status === 'cancelled' && run.deliveredAt === null && run.cancelledStatusPending) {
    return readResearch(deps, run, run.uoaIdentity, run.connectorId)
  }
  if (run.status === 'cancelled' && run.deliveredAt === null && needsDeepWaterSummary(run)) {
    const summary = await saveDeepWaterSummary(deps, run)
    if (summary === 'identity') return blockOnIdentity(deps, run)
    if (summary === 'retry') return retryLater(deps, run, { outcome: 'unavailable', reason: 'Verified summary is not saved yet' })
    return
  }
  if (run.status === 'drafting') return readBrief(deps, run, run.uoaIdentity, run.connectorId)
  if (run.status === 'running' || run.status === 'needs_setup') {
    return readResearch(deps, run, run.uoaIdentity, run.connectorId)
  }
}

export const runDeepWaterWatch = async (
  deps: DeepWaterWatchDeps,
  payload: DeepWaterRunWatchJobPayload,
): Promise<void> => {
  const run = await readDeepWaterBriefRun(deps.prisma, payload).catch((error: unknown) => {
    captureWorkerRemoteFault(error, 'deepwater', 'watch_run_load_failed')
    throw error
  })
  // A newer claim supersedes this one.
  if (!run || run.reconcileSeq !== payload.reconcileSeq) return
  await watchDeepWaterRun(deps, run)
}

export const watchDeepWaterRun = async (
  ...args: Parameters<typeof watchDeepWaterRunUnchecked>
): ReturnType<typeof watchDeepWaterRunUnchecked> => {
  try {
    return await watchDeepWaterRunUnchecked(...args)
  } catch (error) {
    captureWorkerRemoteFault(error, 'deepwater', 'watch_job_failed')
    throw error
  }
}
