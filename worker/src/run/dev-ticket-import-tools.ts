import { mergedWriterTarget } from '../control/ticket-merge-reconciliation.js'
import { publicThreadUrl } from '@nessie/mcp-manage'
import { redactDetectedSecrets } from '@nessie/schemas'
import { authorizeDevThread, hasDevTicketLaunchTool } from './dev-thread-authority.js'
import { followHandedOffSession } from './dev-ticket-handoff.js'
import { sessionHistoryKey } from '../control/ticket-session-history.js'
import { confirmImport, discoverImports, importBinding, selectImport, type Candidate, type Discovery,
  type Scan } from './dev-ticket-import.js'
import { importPulls, otherWork, type FollowUp } from './dev-ticket-linked-pulls.js'
import { publisher } from './dev-ticket-pull-request.js'
import { resumeFollowUp } from './dev-ticket-follow-up.js'
import { digest } from './dev-ticket-workspace.js'
import { identity, idle, pullLinks } from './dev-ticket-import-proof.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const retry = 'Verify Computer pairing, access and import history, then inspect again. Do not launch another writer.'

// Tool output redacts high-entropy digests. Give the agent a stable UUIDv8
// identifier for this exact observation, never the internal fingerprint.
// Resolve it against fresh authorized candidates. Only the full fingerprint
// participates in locks, comparisons, handoffs and settlement receipts.
const importReference = (token: string) => digest(['ticket-import-reference-v1', token]).slice(0, 32)
  .replace(/^(........)(....).(...).(...)(............)$/u, '$1-$2-8$3-a$4-$5')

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
  if (receipt && receipt.token === deps.writer.intent.importAttempt?.token
    && ref && matchesReference(receipt.token, ref)) {
    const target = await mergedWriterTarget(deps.db, deps.writer, deps.link, true)
    if (target?.triggerId === deps.triggerId && target.sha === receipt.sha) {
      return { sessionId: deps.writer.id, candidates: [], incomplete: false, status: 'settled',
        notice: 'Settlement was confirmed for the selected import at this merge.' }
    }
  }
  const scan = await discoverImports(deps)
  const chosen = ref ? referencedCopy(scan, ref) : selectImport(scan, deps.writer.intent.importToken)
  const candidates = []
  for (const c of scan.candidates) {
    await authorize(ctx, deps, c)
    const detail = c === chosen ? await contents(c) : undefined
    const t = await confirmImport(deps.db, deps, c, false)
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
        if (c.source.movedTo && c.source.archived && c.source.settled && idle(t) && !t.settled
          && !deps.writer.intent.importAttempt && !deps.writer.intent.importSettlement) followUp = pulls.followUp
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
      importRef: importReference(c.token), busy: !idle(t), settled: t.settled,
      pending: t.pendingRequestCount, ...detail })
  }
  return { sessionId: deps.writer.id, candidates, incomplete: scan.incomplete,
    status: !chosen ? candidates.length ? 'ambiguous' : 'unavailable' : !idle(chosen.page.thread) ? 'busy' : 'verified',
    notice: candidates.some(c => c.followUp) ? 'An open follow-up needs verification. To resume a permitted one, '
      + 'pass its followUp object, importRef and original sessionId to dev_thread_recover. No launch or approval.'
      : chosen ? 'Read only. For a verified idle copy after merge and release, use dev_thread_recover '
      + 'with the original sessionId, its importRef and settleOnly:true. Verify the receipt. '
      + 'Never duplicate a writer.'
      : candidates.length ? 'Inspect by importRef. Confirm the intended destination before relinking.' : retry }
}

export async function relinkImport(ctx: BuiltinToolRuntimeContext, deps: Discovery, ref: string,
  settleOnly = false, followUp?: FollowUp, host = publisher) {
  if (!hasDevTicketLaunchTool(ctx.resolvedBuiltinToolIds)) throw new Error('Ticket launch authority is required for recovery.')
  const { writer, db } = deps
  if (writer.intent.importSuccessor) throw new Error('Read references:true to find the current ticket writer.')
  const c = referencedCopy(await discoverImports(deps), ref)
  if (!c || !idle(c.page.thread) || c.page.thread.settled) throw new Error(retry)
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
  if (settleOnly && await otherWork(deps, c).catch(() => true)) throw new Error('Check linked pull requests first.')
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
      intent = (intent - 'importCleanup' - 'importAttempt') || ${JSON.stringify(selection)}::jsonb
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
