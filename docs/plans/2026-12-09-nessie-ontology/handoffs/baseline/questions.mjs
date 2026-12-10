// Ontology step 0 baseline: the three questions (retrieval.md "The three questions, before and after").
//
//   node questions.mjs --dry-run              print the plan; sends nothing, reads nothing
//   node questions.mjs --question ticket      ask ONE question cold and wait for its run(s) to finish
//
// One question per invocation, and only inside the shared Maxis inference lock: the runbook's
// `run-local-eval.ps1 -Action { … }` block sets ONTOLOGY_BASELINE_INFERENCE_LOCK=held for exactly one
// question. Without that flag nothing is sent. It also refuses while any run or run job is still open.
//
// The member opens a fresh conversation with the seeded agent (POST /api/agents/:agentId/conversations,
// api/src/routes/agent-conversations.ts:114, opener posted in the same call at :201-217), then the run's
// records are read from the baseline's own tables (README "Where the numbers come from").
// Writes questions/<id>-<timestamp>.json to BASELINE_OUT_DIR. Prints no token or password.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import {
  apiCall, apiSignIn, assertLoopbackDatabase, env, fail, loadFixture, loadMemberCredentials, outDir, runHeader, writeJson,
} from './baseline-lib.mjs'
import { loadRunRecords, openWork, progressFingerprint, runsForMessage } from './questions-db.mjs'

const SCRIPT = 'questions'
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const chosen = args.filter((arg, index) => args[index - 1] === '--question')

const QUESTIONS = (fixture) => ({
  ticket: { text: `Everything about ticket "${fixture.ticket.title}"`, substitution: null },
  document: { text: `What changed around document "${fixture.knowledge.documentY.title}" this month and who needs to know`,
    substitution: null },
  deal: {
    text: `State of the ${fixture.clients.customer.company} conversation and what was promised`,
    substitution: fixture.substitutions?.find((item) => item.question === 'D') ?? {
      question: 'D', original: 'State of deal D and what was promised', reason: 'no local CRM store' },
  },
})

// The lock is checked before anything else is read: a real run outside it stops here.
if (!dryRun && env('ONTOLOGY_BASELINE_INFERENCE_LOCK') !== 'held') {
  fail(SCRIPT, 'not under the inference lock: run inside run-local-eval.ps1 -Action { … } with '
    + 'ONTOLOGY_BASELINE_INFERENCE_LOCK=held (README "Run order"). Nothing was sent.', 4)
}

// A dry run works before the seed exists: it then prints placeholders where the fixture's names go.
const PLACEHOLDER = { agent: { id: '<agentId>', name: '<agent>' }, channel: { id: '<channelId>' },
  clients: { customer: { company: '<customer company>' } }, knowledge: { documentY: { title: '<document Y title>' } },
  ticket: { title: '<ticket X title>' } }
const fixtureAvailable = () => Boolean(env('BASELINE_FIXTURE_FILE') || env('BASELINE_OUT_DIR'))
  && existsSync(env('BASELINE_FIXTURE_FILE', join(env('BASELINE_OUT_DIR', ''), 'fixture.json')))
const fixture = dryRun && !fixtureAvailable() ? PLACEHOLDER : loadFixture(SCRIPT)
const questions = QUESTIONS(fixture)

if (dryRun) {
  console.log(JSON.stringify({
    dryRun: true,
    sends: 'nothing',
    lock: 'each non-dry run needs ONTOLOGY_BASELINE_INFERENCE_LOCK=held, set inside one run-local-eval.ps1 -Action block',
    agent: fixture.agent, channelId: fixture.channel.id,
    perQuestion: [
      'POST /api/auth/session (local password sign-in as the synthetic member)',
      'refuse if any run is pending/running or a run.execute / orchestrate.decide job is open',
      `POST /api/agents/${fixture.agent.id}/conversations {channelId, title, message, clientMessageId}`,
      'poll runs by trigger_message_id and thread until every run is terminal and no new run appears for 20 s',
      'read runs, tool_calls, token_ledger_events, task_events(run.timing), messages(run-reply:<runId>)',
      'wait for jobs enqueued since the send to settle (bounded), then write the receipt',
    ],
    questions: Object.entries(questions).map(([id, question]) => ({ id, ...question })),
  }, null, 2))
  process.exit(0)
}

if (chosen.length !== 1 || !questions[chosen[0]]) {
  fail(SCRIPT, `pass exactly one --question (${Object.keys(questions).join(' | ')}); one question per locked entry`)
}
const questionId = chosen[0]
const question = questions[questionId]
const database = assertLoopbackDatabase(SCRIPT)
const credentials = loadMemberCredentials(SCRIPT)
const out = outDir(SCRIPT, 'questions')
const idleLimitMs = Number(env('BASELINE_RUN_IDLE_LIMIT_MS', String(20 * 60_000)))
const settleMs = Number(env('BASELINE_RUN_SETTLE_MS', '20000'))
const drainLimitMs = Number(env('BASELINE_QUEUE_DRAIN_MS', '120000'))
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()
try {
  const ready = await fetch(`${env('API_URL', 'http://127.0.0.1:15454')}/api/health/ready`).catch(() => null)
  if (!ready?.ok) fail(SCRIPT, `API not ready (GET /api/health/ready → ${ready?.status ?? 'no answer'})`, 3)
  const busy = await openWork(prisma)
  if (busy.runs.length || busy.jobs.length) {
    fail(SCRIPT, `refusing to send while work is open: ${busy.runs.length} run(s), ${busy.jobs.length} run job(s)`, 3)
  }

  const token = await apiSignIn(SCRIPT, credentials)
  const sentAt = new Date()
  const clientMessageId = randomUUID()
  const started = await apiCall(token, 'POST', `/api/agents/${fixture.agent.id}/conversations`, {
    channelId: fixture.channel.id, clientMessageId, message: question.text,
    title: `Baseline ${questionId} ${sentAt.toISOString().slice(0, 16)}`,
  })
  const conversation = started.json?.data?.conversation
  const message = started.json?.data?.message
  const sent = { at: sentAt.toISOString(), httpStatus: started.status, errorCode: started.json?.error?.code ?? null,
    threadId: conversation?.id ?? null, channelId: conversation?.channel?.id ?? null, messageId: message?.id ?? null,
    serverTiming: started.serverTiming }
  if (started.status !== 201 || !sent.threadId || !sent.messageId) {
    const file = join(out, `${questionId}-${sentAt.toISOString().replace(/[:.]/g, '-')}.json`)
    writeJson(file, { ...runHeader(import.meta.url, { script: SCRIPT, database }), question: { id: questionId, ...question },
      sent, outcome: 'not_sent' })
    fail(SCRIPT, `conversation start refused: HTTP ${started.status} ${sent.errorCode ?? ''}; receipt ${file}`, 5)
  }

  // Wait without a total timeout: stop only after `idleLimitMs` with no progress at all.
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
    const parked = runs.length > 0 && runs.every((run) => ['completed', 'failed', 'cancelled', 'waiting_approval',
      'waiting_input'].includes(run.status)) && !terminal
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

  // Follow-on jobs the run enqueued (memory, embeddings, alerts) settle inside the same lock entry.
  const drainStarted = Date.now()
  let queueAfterRun = await openWork(prisma, sentAt)
  while (queueAfterRun.sinceSend.open > 0 && Date.now() - drainStarted < drainLimitMs) {
    await sleep(3000)
    queueAfterRun = await openWork(prisma, sentAt)
  }

  const records = await loadRunRecords(prisma, { messageId: sent.messageId, threadId: sent.threadId })
  const answered = Boolean(records.answer?.content)
  const receipt = {
    ...runHeader(import.meta.url, { script: SCRIPT, database }),
    question: { id: questionId, ...question },
    cold: 'a new conversation in the seeded channel; no earlier turn in its thread',
    lock: { flag: 'ONTOLOGY_BASELINE_INFERENCE_LOCK=held' },
    sent,
    outcome: outcome === 'finished' ? (answered ? 'answered' : 'finished_without_reply') : outcome,
    observed: { endAt: observedEndAt.toISOString(), clientWallMs: observedEndAt.getTime() - sentAt.getTime(),
      settleMs, idleLimitMs },
    ...records,
    queueAfterRun: { waitedMs: Date.now() - drainStarted, ...queueAfterRun.sinceSend },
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
