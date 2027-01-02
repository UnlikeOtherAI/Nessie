import { mergedWriterTarget } from '../control/verified-writer-merge.js'
import { publicThreadUrl } from '@nessie/mcp-manage'
import { redactDetectedSecrets } from '@nessie/schemas'
import { authorizeDevThread, hasDevTicketLaunchTool } from './dev-thread-authority.js'
import { followHandedOffSession } from './dev-ticket-handoff.js'
import { sessionHistoryKey } from '../control/ticket-session-history.js'
import { confirmImport, discoverImports, importBinding, selectImport, type Candidate, type Discovery,
  type ImportSourceUnavailableReason, type Scan, type UnavailableImportSource } from './dev-ticket-import.js'
import { importPulls, otherWork, verifyRetiredPulls, type FollowUp } from './dev-ticket-linked-pulls.js'
import { publisher } from './dev-ticket-pull-request.js'
import { canResumeImport, resumeFollowUp } from './dev-ticket-follow-up.js'
import { identity, idlePage, importReference, pullLinks } from './dev-ticket-import-proof.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const retry = 'Import unverified. Recheck the original session and access, then read imports:true again. '
  + 'Do not launch another writer.'

const RECOVERABLE_IMPORT_REASONS = new Set<ImportSourceUnavailableReason>([
  'offline', 'turned_off', 'owner_paused', 'work_paused',
  'computer_unavailable', 't3_unreachable', 't3_invalid_response', 'scan_failed',
])

async function clearImportScanUnavailable(db: Discovery['db'], writer: Discovery['writer']) {
  const prior = writer.intent.importScanUnavailable
  if (!prior) return
  const changed = await db.$executeRaw`UPDATE dev_ticket_writers SET intent = intent - 'importScanUnavailable'
    WHERE id = ${writer.id}::uuid AND released_at IS NOT NULL
      AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor'
      AND intent->>'importToken' IS NOT DISTINCT FROM ${writer.intent.importToken ?? null}::text
      AND intent->'importScanUnavailable' IS NOT DISTINCT FROM ${JSON.stringify(prior)}::jsonb`
  if (changed) writer.intent.importScanUnavailable = undefined
}

// Track recoverable sibling Computer outages on released PR writers so the sweep
// can tighten 12h idle backoff once a blocking peer reconnects or unpauses.
async function recordImportScanAvailability(db: Discovery['db'], writer: Discovery['writer'], scan: Scan) {
  if (!writer.releasedAt || !writer.prNumber || writer.workUnitId
    || writer.intent.importSuccessor || writer.intent.importSettlement) return
  if (!scan.incomplete) return clearImportScanUnavailable(db, writer)
  const byEnv = new Map<string, { machineId: string; reasons: Set<ImportSourceUnavailableReason> }>()
  for (const source of scan.unavailableSources) {
    if (!source.environmentId || !source.machineId || !RECOVERABLE_IMPORT_REASONS.has(source.reason)) continue
    const entry = byEnv.get(source.environmentId)
    if (entry) entry.reasons.add(source.reason)
    else byEnv.set(source.environmentId, { machineId: source.machineId, reasons: new Set([source.reason]) })
  }
  if (!byEnv.size) return clearImportScanUnavailable(db, writer)
  const peers = [...byEnv.entries()].flatMap(([environmentId, { machineId, reasons }]) => {
    const snap = scan.peerSnapshots.get(machineId)
    if (!snap) return []
    const status = reasons.has('offline') && snap.status === 'online'
      ? 'offline'
      : reasons.has('turned_off') && snap.status === 'online'
        ? 'paused'
        : snap.status
    const paused = Boolean(snap.paused || reasons.has('owner_paused') || reasons.has('work_paused'))
    return [{ environmentId, machineId, status, epoch: snap.epoch, paused }]
  })
  if (!peers.length) return clearImportScanUnavailable(db, writer)
  const prior = writer.intent.importScanUnavailable
  const recorded = { at: new Date().toISOString(), peers }
  const changed = await db.$executeRaw`UPDATE dev_ticket_writers
    SET intent = intent || ${JSON.stringify({ importScanUnavailable: recorded })}::jsonb
    WHERE id = ${writer.id}::uuid AND released_at IS NOT NULL
      AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor'
      AND intent->>'importToken' IS NOT DISTINCT FROM ${writer.intent.importToken ?? null}::text
      AND intent->'importScanUnavailable' IS NOT DISTINCT FROM ${prior ? JSON.stringify(prior) : null}::jsonb`
  if (changed) writer.intent.importScanUnavailable = recorded
}

function unavailableNotice(sources: readonly UnavailableImportSource[]) {
  if (!sources.length) return retry
  const shown = sources.slice(0, 3)
    .map(s => `${s.environmentId ?? 'an inaccessible sibling Computer'} (${s.reason})`).join(', ')
  const suffix = sources.length > 3 ? ` (+${sources.length - 3} more)` : ''
  return `Import verification was incomplete on ${shown}${suffix}. Verify that Computer's T3 Code connection, `
    + 'pairing or access, then inspect again. Do not launch another writer.'
}

// Accept a prior worker's exact identifier while a rollout drains.
const matchesReference = (token: string, ref: string) => ref === token || importReference(token) === ref
function referencedCopy(scan: Scan, ref: string) {
  const matches = scan.candidates.filter(c => matchesReference(c.token, ref))
  return matches.length === 1 ? matches[0] : undefined
}

async function authorize(ctx: BuiltinToolRuntimeContext, deps: Discovery, c: Candidate) {
  const { writer } = deps
  for (const env of [deps.link.environmentId, c.env.id]) {
    const auth = await authorizeDevThread(ctx, env, writer.taskId)
    if (auth.workId !== writer.workId || auth.teamId !== writer.teamId || auth.projectId !== writer.projectId
      || auth.triggerId !== deps.triggerId) throw new Error('Stale ticket assignment.')
  }
}

async function contents(c: Candidate) {
  const { thread: t } = c.page
  // A subsequent private conversation can fill the tail. Only request the earlier proven replies.
  const entries = []
  for (const position of c.proof.work) {
    const page = await c.client.read(t.threadId, { limit: 1, messages: true, afterPosition: position - 1 }, 2000)
    if (identity(page.thread) !== identity(t)) throw new Error(retry)
    const i = page.items[0]
    if (i?.position === position && i.type === 'assistant_message' && i.sourceThreadId === t.threadId
      && i.visibility === 'local' && i.runId && c.proof.visible.has(i.runId) && i.text) {
      entries.push({ text: redactDetectedSecrets(i.text), truncated: i.textTruncated })
    }
  }
  const withheld = !t.latestRunId || !c.proof.visible.has(t.latestRunId)
  const questions: string[] = []
  // T3 lists user input separately from secrets and approvals. Never retrieve answers or expose controls.
  if (!withheld && t.pendingRequestCount && (!t.activeRunId || t.activeRunId === t.latestRunId)
    && c.proof.rows.length === c.proof.visible.size) {
    for (const id of (await c.client.pendingQuestions(t.threadId)).slice(0, 5)) {
      const card = await c.client.readQuestion(t.threadId, id)
      for (const q of card.questions) if (questions.length < 5) questions.push(redactDetectedSecrets(q.question))
    }
  }
  return { entries, withheld, questions }
}

export async function inspectImports(ctx: BuiltinToolRuntimeContext, deps: Discovery, ref?: string,
  host = publisher) {
  if (deps.writer.intent.importSuccessor) return { sessionId: deps.writer.id, candidates: [], incomplete: false,
    status: 'transferred', notice: 'An admitted follow-up now owns this copy. Read references:true on the ticket.' }
  const receipt = deps.writer.intent.importSettlement
  const recorded = receipt && ref && matchesReference(receipt.token, ref) ? receipt : undefined
  if (recorded && recorded.token === deps.writer.intent.importAttempt?.token) {
    const target = await mergedWriterTarget(deps.db, deps.writer, deps.link, true)
    if (target?.triggerId === deps.triggerId && target.sha === recorded.sha) {
      return { sessionId: deps.writer.id, candidates: [], incomplete: false, status: 'settled',
        notice: 'Settlement was confirmed for the selected import at this merge.' }
    }
  }
  const scan = await discoverImports(deps)
  if ('deferred' in scan && scan.deferred) {
    return { sessionId: deps.writer.id, candidates: [], incomplete: true, status: 'unavailable',
      deferred: scan.deferred,
      notice: (scan.deferred === 'source_busy'
        ? 'The original session has pending or unconfirmed work. Recheck its status when idle.'
        : 'The original session is neither archived nor marked as moved. Check its work and settlement policy first.')
        + ' No other Computer was checked. This result gives no evidence of a connection issue or missing copies. '
        + 'Do not request pairing changes, launch another writer or bypass a ticket hold on this evidence.' }
  }
  const chosen = ref ? referencedCopy(scan, ref) : selectImport(scan, deps.writer.intent.importToken)
  const candidates = []
  for (const c of scan.candidates) {
    await authorize(ctx, deps, c)
    const detail = c === chosen ? await contents(c) : undefined
    const latest = await confirmImport(deps.db, deps, c, false)
    const t = latest.thread
    if (t.pendingRequestCount !== c.page.thread.pendingRequestCount || t.activeRunId !== c.page.thread.activeRunId) {
      throw new Error(retry)
    }
    await authorize(ctx, deps, c)
    let followUp: FollowUp | undefined
    let otherPullRequest: boolean | undefined
    if (deps.writer.releasedAt) {
      try {
        const pulls = await importPulls(deps, c, host)
        otherPullRequest = !!pulls.followUp
        // An external receipt describes a past observation. Even the pinned copy
        // can reopen while an acknowledgement is lost or a new PR is linked.
        if (!pulls.followUp && recorded?.token === c.token && c === chosen && recorded.settledAt && idlePage(latest)
          && t.settled && t.settledAt === recorded.settledAt && pullLinks(t) === pullLinks(c.page.thread)
          && deps.writer.intent.importToken === c.token && !deps.writer.intent.importAttempt) {
          const target = await mergedWriterTarget(deps.db, deps.writer, deps.link, true)
          if (target?.triggerId === deps.triggerId && target.sha === recorded.sha) {
            await verifyRetiredPulls(deps.writer, t.pullRequests ?? [], await host(deps.route))
            const current = await confirmImport(deps.db, deps, c, false)
            if (!idlePage(current) || !current.thread.settled || current.thread.settledAt !== recorded.settledAt
              || pullLinks(current.thread) !== pullLinks(t)) throw new Error(retry)
            return { sessionId: deps.writer.id, candidates: [], incomplete: false, status: 'settled',
              notice: 'T3 still reports the selected settlement. No open branch PR was found.' }
          }
        }
        if (pulls.followUp && c.source.movedTo && c.source.archived && c.source.settled && idlePage(latest)
          && canResumeImport(deps.writer.intent, c.token, t)) {
          if (!t.settled) followUp = pulls.followUp
          else if (t.settledAt && ctx.resolvedBuiltinToolIds?.has('dev_thread_organize')) {
            followUp = { ...pulls.followUp, reopenSettledAt: t.settledAt }
          }
        }
      } catch { otherPullRequest = true }
    }
    const sessionKey = sessionHistoryKey(deps.writer, c.env.remoteEnvironmentId, t.projectId, t.threadId)
    // Prove the current destination before labelling a historical match.
    // The inventory is deliberately never a selection or authority input.
    const previouslyLinked = deps.writer.intent.importBinding === importBinding(deps.writer, c)
      || !!await deps.db.devTicketSessionHistory.findFirst({ where: {
        taskId: deps.writer.taskId, writerId: deps.writer.id, sessionKey, role: 'import',
      }, select: { sessionKey: true } })
    candidates.push({ previouslyLinked, otherPullRequest, followUp, environmentId: c.env.id, threadId: t.threadId,
      link: publicThreadUrl(t.link),
      importRef: importReference(c.token), busy: !idlePage(latest), settled: t.settled,
      pending: t.pendingRequestCount, ...detail })
  }
  const { importToken, importBinding: binding, importAttempt, unsettledImportAt } = deps.writer.intent
  const hasKnownImport = Boolean(ref || importToken || binding || importAttempt || unsettledImportAt)
    || (!scan.incomplete && !candidates.length && Boolean(await deps.db.devTicketSessionHistory.count({
      where: { taskId: deps.writer.taskId, writerId: deps.writer.id, role: 'import' },
    })))
  await recordImportScanAvailability(deps.db, deps.writer, scan)
  const cleanNone = !scan.incomplete && !hasKnownImport
  return { sessionId: deps.writer.id, candidates, incomplete: scan.incomplete,
    ...(scan.unavailableSources.length ? { unavailableSources: scan.unavailableSources } : {}),
    status: !chosen
      ? candidates.length ? 'ambiguous' : cleanNone ? 'none' : 'unavailable'
      : !idlePage(chosen.page) ? 'busy' : 'verified',
    notice: candidates.some(c => c.followUp) ? 'An open follow-up needs verification. To resume a permitted one, '
      + 'pass its followUp object, importRef and original sessionId to dev_thread_recover. '
      + 'reopenSettledAt reopens only that settlement. No launch or approval.'
      : chosen?.page.thread.settled ? 'Already settled in T3. Verify the PR and settlement evidence. Do not resend.'
      : chosen ? 'Read only. For a verified idle copy after merge and release, use dev_thread_recover '
      + 'with the original sessionId, its importRef and settleOnly:true. Verify the receipt. '
      + 'Never duplicate a writer.'
      : candidates.length ? 'Inspect by importRef. Confirm the intended destination before relinking.'
      : cleanNone ? 'No unsettled imported copies were found on any connected eligible sibling Computer.'
      : unavailableNotice(scan.unavailableSources) }
}

export async function relinkImport(ctx: BuiltinToolRuntimeContext, deps: Discovery, ref: string,
  settleOnly = false, followUp?: FollowUp, host = publisher) {
  if (!hasDevTicketLaunchTool(ctx.resolvedBuiltinToolIds)) throw new Error('Ticket launch authority is required for recovery.')
  const { writer, db } = deps
  if (writer.intent.importSuccessor) throw new Error('Read references:true to find the current ticket writer.')
  const c = referencedCopy(await discoverImports(deps), ref)
  if (!c || !idlePage(c.page) || (c.page.thread.settled && !followUp?.reopenSettledAt)) throw new Error(retry)
  const { token } = c
  await authorize(ctx, deps, c)
  if (followUp) {
    if (settleOnly) throw new Error('An open follow-up cannot be settled.')
    return resumeFollowUp(ctx, deps, c, followUp, () => authorize(ctx, deps, c), host)
  }
  if (settleOnly && (!writer.withdrawnAt || !writer.releasedAt || !c.source.settled || !c.source.archived)) {
    throw new Error('Only released, merged writers with a settled original can select cleanup.')
  }
  const prior = writer.intent.importAttempt
  if (prior && (!settleOnly || prior.token === token || prior.threadId !== c.page.thread.threadId
    || prior.environmentId !== c.env.id)) throw new Error(retry)
  if (settleOnly && await otherWork(deps, c, host).catch(() => true)) {
    throw new Error('Check linked pull requests first.')
  }
  if (!writer.withdrawnAt) {
    const moved = await followHandedOffSession({ ...deps, token })
    if (!moved) throw new Error(retry)
    return { sessionId: writer.id, environmentId: c.env.id, moved: true }
  }
  // A released writer stays released. Pin the verified copy for reading and merge cleanup only.
  await db.$transaction(async tx => {
    await confirmImport(tx, deps, c, true)
    const target = settleOnly ? await mergedWriterTarget(tx, writer, deps.link, true) : null
    if (settleOnly && (!target || target.triggerId !== deps.triggerId)) throw new Error(retry)
    const selection = { importToken: token, ...(target ? { importCleanup: { token, sha: target.sha,
      pulls: pullLinks(c.page.thread) } } : {}) }
    const changed = await tx.$executeRaw`UPDATE dev_ticket_writers SET checked_at = NULL,
      intent = (intent - 'importCleanup' - 'importAttempt' - 'importScanUnavailable')
        || ${JSON.stringify(selection)}::jsonb
      WHERE id = ${writer.id}::uuid AND released_at IS NOT NULL AND withdrawn_at IS NOT NULL
        AND intent->'importCleanup' IS NOT DISTINCT FROM ${writer.intent.importCleanup
          ? JSON.stringify(writer.intent.importCleanup) : null}::jsonb
        AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor'
        AND intent->'importAttempt' IS NOT DISTINCT FROM ${prior ? JSON.stringify(prior) : null}::jsonb
        AND intent->>'importToken' IS NOT DISTINCT FROM ${writer.intent.importToken ?? null}::text`
    if (!changed) throw new Error(retry)
  }, { timeout: 30_000 })
  return { sessionId: writer.id, environmentId: c.env.id, readOnly: true, cleanupRequested: settleOnly }
}
