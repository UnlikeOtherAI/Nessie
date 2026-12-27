import { publicThreadUrl } from '@nessie/mcp-manage'
import { redactDetectedSecrets } from '@nessie/schemas'
import { authorizeDevThread, hasDevTicketLaunchTool } from './dev-thread-authority.js'
import { followHandedOffSession } from './dev-ticket-handoff.js'
import { confirmImport, discoverImports, selectImport, type Candidate, type Discovery } from './dev-ticket-import.js'
import { identity, idle } from './dev-ticket-import-proof.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const retry = 'Verify Computer pairing, access and import history, then inspect again. Do not launch another writer.'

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

export async function inspectImports(ctx: BuiltinToolRuntimeContext, deps: Discovery, token?: string) {
  const scan = await discoverImports(deps)
  const chosen = selectImport(scan, token ?? deps.writer.intent.importToken)
  const candidates = []
  for (const c of scan.candidates) {
    await authorize(ctx, deps, c)
    const detail = c === chosen ? await contents(c) : undefined
    const t = await confirmImport(deps.db, deps, c, false)
    if (t.pendingRequestCount !== c.page.thread.pendingRequestCount || t.activeRunId !== c.page.thread.activeRunId) {
      throw new Error(retry)
    }
    await authorize(ctx, deps, c)
    candidates.push({ environmentId: c.env.id, threadId: t.threadId, link: publicThreadUrl(t.link),
      importToken: c.token, busy: !idle(t), settled: t.settled, pending: t.pendingRequestCount, ...detail })
  }
  return { sessionId: deps.writer.id, candidates, incomplete: scan.incomplete,
    status: !chosen ? candidates.length ? 'ambiguous' : 'unavailable' : !idle(chosen.page.thread) ? 'busy' : 'verified',
    notice: chosen ? 'Read only. Handle outstanding requests in T3 Code. Never start a duplicate writer.'
      : candidates.length ? 'Inspect a verified copy by importToken. Confirm the intended destination before relinking.' : retry }
}

export async function relinkImport(ctx: BuiltinToolRuntimeContext, deps: Discovery, token: string) {
  if (!hasDevTicketLaunchTool(ctx.resolvedBuiltinToolIds)) throw new Error('Ticket launch authority is required for recovery.')
  const { writer, db } = deps
  const c = selectImport(await discoverImports(deps), token)
  if (!c || !c.proof.shareable || !idle(c.page.thread) || c.page.thread.settled) throw new Error(retry)
  await authorize(ctx, deps, c)
  if (!writer.withdrawnAt) {
    const moved = await followHandedOffSession({ ...deps, token })
    if (!moved) throw new Error(retry)
    return { sessionId: writer.id, environmentId: c.env.id, moved: true }
  }
  // A released writer stays released. Pin the verified copy for reading and merge cleanup only.
  await db.$transaction(async tx => {
    await confirmImport(tx, deps, c, true)
    const changed = await tx.$executeRaw`UPDATE dev_ticket_writers SET checked_at = NULL,
      intent = intent || jsonb_build_object('importToken', ${token}::text)
      WHERE id = ${writer.id}::uuid AND released_at IS NOT NULL AND withdrawn_at IS NOT NULL
        AND NOT (intent ? 'importAttempt' OR intent ? 'importSettlement')
        AND intent->>'importToken' IS NOT DISTINCT FROM ${writer.intent.importToken ?? null}::text`
    if (!changed) throw new Error(retry)
  }, { timeout: 30_000 })
  return { sessionId: writer.id, environmentId: c.env.id, readOnly: true }
}
