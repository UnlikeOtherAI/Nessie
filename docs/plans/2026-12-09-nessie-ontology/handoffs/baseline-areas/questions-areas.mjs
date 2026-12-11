// Ontology baseline-areas: one packaged question per invocation, inside the Maxis inference lock.
//
//   node questions-areas.mjs --dry-run                       list the bank (sends nothing, reads nothing)
//   node questions-areas.mjs --question TB-Q1                ask ONE question cold and record its run(s)
//
// Copy this file next to the step 0 scripts (it imports ./baseline-lib.mjs and ./questions-db.mjs, so it
// runs from the same checkout directory as questions.mjs) and set BASELINE_QUESTION_BANK to the absolute path of
// question-bank.json. The bank holds no answers: the expected-fact keys live outside every checkout.
//
// Same flow, receipt shape and guards as questions.mjs; what differs:
//   - the questions come from the bank, each naming its fixture, actor and lane;
//   - `lane: "mcp"` entries are refused here (a paired program asks them, not a chat conversation);
//   - the asking actor is `member` (credentials.json) or another file credentials.<actor>.json written by the
//     tranche's seed, in the same shape as credentials.json's `member`;
//   - the agent's `thinking` must be `quick` (low reasoning effort), unless BASELINE_EFFORT_OVERRIDE names why not;
//   - nothing is sent without ONTOLOGY_BASELINE_INFERENCE_LOCK=held, set inside one run-local-eval.ps1 -Action block.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import {
  apiCall, apiSignIn, assertLoopbackDatabase, env, fail, loadFixture, loadMemberCredentials, outDir, readJson,
  runHeader, writeJson,
} from './baseline-lib.mjs'
import { loadRunRecords, openWork, progressFingerprint, runsForMessage } from './questions-db.mjs'

const SCRIPT = 'questions-areas'
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const chosen = args.filter((arg, index) => args[index - 1] === '--question')

const bankPath = env('BASELINE_QUESTION_BANK')
if (!bankPath || !existsSync(bankPath)) fail(SCRIPT, 'BASELINE_QUESTION_BANK must name question-bank.json (absolute path)')
const bank = readJson(bankPath)
const byId = new Map(bank.questions.map((entry) => [entry.id, entry]))

if (dryRun) {
  console.log(JSON.stringify({
    dryRun: true, sends: 'nothing', reasoningEffort: bank.reasoningEffort,
    lock: 'each non-dry run needs ONTOLOGY_BASELINE_INFERENCE_LOCK=held inside one run-local-eval.ps1 -Action block',
    fixtures: bank.fixtures,
    questions: bank.questions.map(({ id, lane, asActor, fixture, kind }) => ({ id, lane, asActor, fixture, kind,
      runnable: lane === 'chat' })),
  }, null, 2))
  process.exit(0)
}

if (env('ONTOLOGY_BASELINE_INFERENCE_LOCK') !== 'held') {
  fail(SCRIPT, 'not under the inference lock: run inside run-local-eval.ps1 -Action { … } with '
    + 'ONTOLOGY_BASELINE_INFERENCE_LOCK=held. Nothing was sent.', 4)
}
if (chosen.length !== 1 || !byId.has(chosen[0])) fail(SCRIPT, `pass exactly one --question (${[...byId.keys()].join(' | ')})`)
const questionId = chosen[0]
const entry = byId.get(questionId)
if (entry.lane !== 'chat') {
  fail(SCRIPT, `${questionId} is an ${entry.lane} lane entry: ask it through a paired program (see mcp-size-probe.mjs `
    + 'for the pairing), not a chat conversation', 6)
}

const fixture = loadFixture(SCRIPT)
const database = assertLoopbackDatabase(SCRIPT)
const out = outDir(SCRIPT, 'questions-areas')

const credentialsFor = (actor) => {
  if (actor === 'member') return loadMemberCredentials(SCRIPT)
  const path = join(outDir(SCRIPT), `credentials.${actor}.json`)
  if (!existsSync(path)) fail(SCRIPT, `${questionId} needs actor "${actor}": ${path} is missing (the tranche's seed writes it, mode 0600)`, 7)
  const { email, password } = readJson(path)
  if (!email || !password) fail(SCRIPT, `${path} has no email and password`, 7)
  return { email, password }
}
const credentials = credentialsFor(entry.asActor)

const idleLimitMs = Number(env('BASELINE_RUN_IDLE_LIMIT_MS', String(20 * 60_000)))
const settleMs = Number(env('BASELINE_RUN_SETTLE_MS', '20000'))
const drainLimitMs = Number(env('BASELINE_QUEUE_DRAIN_MS', '120000'))
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()
try {
  const ready = await fetch(`${env('API_URL', 'http://127.0.0.1:15454')}/api/health/ready`).catch(() => null)
  if (!ready?.ok) fail(SCRIPT, `API not ready (GET /api/health/ready → ${ready?.status ?? 'no answer'})`, 3)

  // Low reasoning effort: agents.thinking = 'quick'. A lane that ignores it (a person's own model) says so by override.
  const [{ thinking } = { thinking: null }] = await prisma.$queryRawUnsafe(
    'SELECT thinking::text AS thinking FROM agents WHERE id = $1::uuid', fixture.agent.id)
  if (thinking !== 'quick' && !env('BASELINE_EFFORT_OVERRIDE')) {
    fail(SCRIPT, `agent ${fixture.agent.id} has thinking=${thinking ?? 'standard'}; set it to quick, or set `
      + 'BASELINE_EFFORT_OVERRIDE to the reason the lane ignores it (recorded in the receipt)', 8)
  }

  const busy = await openWork(prisma)
  if (busy.runs.length || busy.jobs.length) {
    fail(SCRIPT, `refusing to send while work is open: ${busy.runs.length} run(s), ${busy.jobs.length} run job(s)`, 3)
  }

  const token = await apiSignIn(SCRIPT, credentials)
  const sentAt = new Date()
  const started = await apiCall(token, 'POST', `/api/agents/${fixture.agent.id}/conversations`, {
    channelId: fixture.channel.id, clientMessageId: randomUUID(), message: entry.text,
    title: `Baseline ${questionId} ${sentAt.toISOString().slice(0, 16)}`,
  })
  const conversation = started.json?.data?.conversation
  const message = started.json?.data?.message
  const sent = { at: sentAt.toISOString(), httpStatus: started.status, errorCode: started.json?.error?.code ?? null,
    threadId: conversation?.id ?? null, channelId: conversation?.channel?.id ?? null, messageId: message?.id ?? null,
    serverTiming: started.serverTiming }
  const header = { ...runHeader(import.meta.url, { script: SCRIPT, database }), bank: bank.protocol,
    question: entry, effort: { thinking, override: env('BASELINE_EFFORT_OVERRIDE') ?? null } }
  if (started.status !== 201 || !sent.threadId || !sent.messageId) {
    const file = join(out, `${questionId}-${sentAt.toISOString().replace(/[:.]/g, '-')}.json`)
    writeJson(file, { ...header, sent, outcome: 'not_sent' })
    fail(SCRIPT, `conversation start refused: HTTP ${started.status} ${sent.errorCode ?? ''}; receipt ${file}`, 5)
  }

  let lastFingerprint = ''
  let lastProgressAt = Date.now()
  let quietSince = null
  let outcome = null
  for (;;) {
    await sleep(2000)
    const runs = await runsForMessage(prisma, sent.messageId, sent.threadId)
    const fingerprint = await progressFingerprint(prisma, sent.messageId, sent.threadId, runs)
    if (fingerprint !== lastFingerprint) {
      lastFingerprint = fingerprint
      lastProgressAt = Date.now()
    }
    const terminal = runs.length > 0 && runs.every((run) => ['completed', 'failed', 'cancelled'].includes(run.status))
    const parked = runs.length > 0 && !terminal && runs.every((run) => ['completed', 'failed', 'cancelled',
      'waiting_approval', 'waiting_input'].includes(run.status))
    if (terminal || parked) {
      quietSince ??= Date.now()
      if (Date.now() - quietSince >= settleMs) {
        outcome = terminal ? 'finished' : 'parked'
        break
      }
    } else {
      quietSince = null
    }
    if (Date.now() - lastProgressAt >= idleLimitMs) {
      outcome = runs.length ? 'idle_limit_reached' : 'no_run'
      break
    }
  }
  const observedEndAt = new Date()

  const drainStarted = Date.now()
  let queueAfterRun = await openWork(prisma, sentAt)
  while (queueAfterRun.sinceSend.open > 0 && Date.now() - drainStarted < drainLimitMs) {
    await sleep(3000)
    queueAfterRun = await openWork(prisma, sentAt)
  }

  const records = await loadRunRecords(prisma, { messageId: sent.messageId, threadId: sent.threadId })
  const answered = Boolean(records.answer?.content)
  const receipt = {
    ...header,
    cold: 'a new conversation in the seeded channel; no earlier turn in its thread',
    lock: { flag: 'ONTOLOGY_BASELINE_INFERENCE_LOCK=held' },
    sent,
    outcome: outcome === 'finished' ? (answered ? 'answered' : 'finished_without_reply') : outcome,
    observed: { endAt: observedEndAt.toISOString(), clientWallMs: observedEndAt.getTime() - sentAt.getTime(),
      settleMs, idleLimitMs },
    ...records,
    queueAfterRun: { waitedMs: Date.now() - drainStarted, ...queueAfterRun.sinceSend },
    scoring: 'compare answer and tool calls with the expected-fact key outside the checkout (keys/keys.json)',
  }
  const file = join(out, `${questionId}-${sentAt.toISOString().replace(/[:.]/g, '-')}.json`)
  writeJson(file, receipt)
  console.log(JSON.stringify({ question: questionId, outcome: receipt.outcome, runs: records.runs.length,
    toolCalls: records.totals.toolCalls, modelRequests: records.totals.modelRequests,
    inputTokens: records.totals.inputTokens, outputTokens: records.totals.outputTokens,
    wallMsToAnswer: records.totals.wallMsToAnswer, receipt: file }, null, 2))
} finally {
  await prisma.$disconnect()
}
