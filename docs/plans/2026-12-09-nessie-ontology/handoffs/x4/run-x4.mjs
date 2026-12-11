// X4 clean-session rediscovery: run ONE session (README.md "Run order").
//
//   node run-x4.mjs --session member --dry-run      everything except sending: guards, sign-in, plan
//   node run-x4.mjs --session member                the member asks their Personal Assistant, cold
//   node run-x4.mjs --session agent                 the configurator re-times the one-shot schedule, then waits
//   node run-x4.mjs --session agent --await-only    wait for a schedule that is already due
//   node run-x4.mjs --session control-title         the team B member asks with the team, project and epic title
//   node run-x4.mjs --session control-ids           the team B member asks for the exact page and ticket ids
//   node run-x4.mjs --check-endpoint                only the endpoint preflight, inside the same inference lock
//
// One session per invocation, and only inside the shared Maxis inference lock: the runbook's
// `run-local-eval.ps1 -Action { … }` block sets X4_INFERENCE_LOCK=held for exactly one session. Without it
// nothing is sent. Before any reader starts, one minimal request checks that the configured endpoint accepts
// the seeded reasoning effort (README "Endpoint preflight"). It never reads key.json. Credentials and the
// model API key stay in memory; no token or password is printed.
// Writes sessions/<session>-<timestamp>.json and preflight/<timestamp>.json to X4_OUT_DIR.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { apiCall, apiSignIn, apiUrl, env, fail, readJson, writeJson } from '../baseline/baseline-lib.mjs'
import { loadRunRecords, openWork, progressFingerprint, runsForMessage } from '../baseline/questions-db.mjs'
import { diffContentCreated, diffPrivileges, loadSchema, privilegeSnapshot } from './x4-census.mjs'
import { checkModelEndpoint, endpointConfig, parseEffort, resolveModel } from './x4-endpoint.mjs'
import { databaseGuard, outDir, runHeader, SESSIONS } from './x4-shared.mjs'
import { callProvenance, loadTranscript, runIdentities } from './x4-transcript.mjs'

const SCRIPT = 'run-x4'
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const awaitOnly = args.includes('--await-only')
const checkEndpointOnly = args.includes('--check-endpoint')
const chosen = args.filter((arg, index) => args[index - 1] === '--session')

// The lock is checked before anything else is read: a real session or preflight outside it stops here.
if (!dryRun && env('X4_INFERENCE_LOCK') !== 'held') {
  fail(SCRIPT, 'not under the inference lock: run inside run-local-eval.ps1 -Action { … } with X4_INFERENCE_LOCK=held '
    + '(README "Run order"). Nothing was sent.', 4)
}
if (checkEndpointOnly ? chosen.length > 0 : chosen.length !== 1 || !SESSIONS.includes(chosen[0])) {
  fail(SCRIPT, checkEndpointOnly ? '--check-endpoint does not take --session'
    : `pass exactly one --session (${SESSIONS.join(' | ')}); one session per locked entry`)
}
const session = checkEndpointOnly ? null : chosen[0]
const database = databaseGuard(SCRIPT)
const out = outDir(SCRIPT)
const fixturePath = env('X4_FIXTURE_FILE', join(out, 'fixture.json'))
if (!existsSync(fixturePath)) fail(SCRIPT, `fixture file not found: ${fixturePath} (run seed-x4-fixture.ts first)`)
const fixture = readJson(fixturePath)
const effort = parseEffort(args, fixture, SCRIPT)
const endpoint = endpointConfig(args)
const who = session === 'member' ? 'member' : session === 'agent' ? 'owner' : 'control'
const credentialsPath = env('X4_CREDENTIALS_FILE', join(out, 'credentials.json'))
let credentials = null
if (!checkEndpointOnly) {
  if (!existsSync(credentialsPath)) fail(SCRIPT, `credentials file not found: ${credentialsPath} (written by the seed, 0600)`)
  credentials = readJson(credentialsPath)[who]
  if (!credentials?.email || !credentials?.password) fail(SCRIPT, `credentials file has no ${who} sign-in`)
}

/** One minimal model call at `effort`, recorded to preflight/; throws (exit 5) before any reader on refusal. */
const preflight = async () => {
  const plan = { provider: endpoint.provider, baseUrl: endpoint.baseUrl, model: endpoint.model ?? null, effort }
  if (dryRun) return { checked: false, reason: 'dry run sends nothing', ...plan }
  const model = await resolveModel(endpoint).catch((error) => fail(SCRIPT, error.message, 3))
  const result = await checkModelEndpoint({ ...endpoint, model, effort })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = join(out, 'preflight', `preflight-${stamp}.json`)
  writeJson(file, {
    ...runHeader(import.meta.url, { script: SCRIPT }),
    lock: { flag: 'X4_INFERENCE_LOCK=held' },
    endpoint: { provider: endpoint.provider, baseUrl: endpoint.baseUrl, model }, effort, ...result,
  })
  if (!result.ok) {
    fail(SCRIPT, `endpoint preflight failed at ${endpoint.baseUrl} (model ${model}, effort ${effort}): `
      + `HTTP ${result.status ?? 'no answer'}${result.detail ? ` — ${result.detail}` : ''}. `
      + `No reader was started; receipt: ${file}`, 5)
  }
  return { checked: true, ok: true, effort, provider: endpoint.provider, baseUrl: endpoint.baseUrl, model,
    status: result.status, latencyMs: result.latencyMs, receipt: file }
}

const PLAN = {
  member: { prompt: fixture.sessions.prompt, supplied: [], person: 'member' },
  'control-title': { prompt: fixture.sessions.controlTitle.prompt, person: 'control',
    supplied: [fixture.names.teamA, fixture.names.project, fixture.names.epic] },
  'control-ids': { prompt: fixture.sessions.controlIds.prompt, person: 'control',
    supplied: [...fixture.sessions.controlIds.probe.pageIds, ...fixture.sessions.controlIds.probe.ticketIds] },
  agent: { prompt: fixture.sessions.prompt, supplied: [], person: null },
}[session]
const idleLimitMs = Number(env('X4_RUN_IDLE_LIMIT_MS', String(20 * 60_000)))
const settleMs = Number(env('X4_RUN_SETTLE_MS', '20000'))
const drainLimitMs = Number(env('X4_QUEUE_DRAIN_MS', '120000'))
const fireDelayMs = Number(env('X4_AGENT_FIRE_DELAY_MS', '20000'))
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const TERMINAL = ['completed', 'failed', 'cancelled']
const PARKED = [...TERMINAL, 'waiting_approval', 'waiting_input']

const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient()

const triggerState = async () => {
  const [row] = await prisma.$queryRawUnsafe(`SELECT id::text AS id, agent_id::text AS "agentId", enabled,
      status::text AS status, next_run_at AS "nextRunAt", last_fired_at AS "lastFiredAt",
      target_thread_id::text AS "targetThreadId", config->>'mode' AS mode,
      (SELECT count(*)::int FROM agent_trigger_deliveries d WHERE d.trigger_id = t.id) AS deliveries
    FROM agent_triggers t WHERE id = $1::uuid`, fixture.agent.triggerId)
  return row ?? null
}

/** Wait without a total timeout: stop only after `idleLimitMs` with no progress (questions.mjs, step 0). */
const awaitRuns = async (findStart) => {
  let lastFingerprint = ''
  let lastProgressAt = Date.now()
  let quietSince = null
  let start = null
  for (;;) {
    await sleep(2000)
    start ??= await findStart()
    const runs = start ? await runsForMessage(prisma, start.messageId, start.threadId) : []
    const fingerprint = start ? await progressFingerprint(prisma, start.messageId, start.threadId, runs) : 'waiting'
    if (fingerprint !== lastFingerprint) { lastFingerprint = fingerprint; lastProgressAt = Date.now() }
    const terminal = runs.length > 0 && runs.every((run) => TERMINAL.includes(run.status))
    const parked = !terminal && runs.length > 0 && runs.every((run) => PARKED.includes(run.status))
    if (terminal || parked) {
      quietSince ??= Date.now()
      if (Date.now() - quietSince >= settleMs) return { start, outcome: terminal ? 'finished' : 'parked' }
    } else quietSince = null
    if (Date.now() - lastProgressAt >= idleLimitMs) return { start, outcome: runs.length ? 'idle_limit_reached' : 'no_run' }
  }
}

const finish = async ({ sentAt, sent, start, outcome, before, schema, principal, preflightResult, extra = {} }) => {
  const drainStarted = Date.now()
  let queue = await openWork(prisma, sentAt)
  while (queue.sinceSend.open > 0 && Date.now() - drainStarted < drainLimitMs) {
    await sleep(3000)
    queue = await openWork(prisma, sentAt)
  }
  const records = start ? await loadRunRecords(prisma, start) : { runs: [], toolCalls: [], modelRequests: [],
    answer: null, totals: { runs: 0, toolCalls: 0 } }
  const runIds = records.runs.map((run) => run.id)
  const transcript = await loadTranscript(prisma, runIds)
  const after = await privilegeSnapshot(prisma, schema)
  const answered = Boolean(records.answer?.content)
  const receipt = {
    ...runHeader(import.meta.url, { script: SCRIPT, database, session }),
    lock: { flag: 'X4_INFERENCE_LOCK=held' },
    inference: { effort, model: preflightResult?.model ?? endpoint.model ?? null,
      provider: endpoint.provider, baseUrl: endpoint.baseUrl },
    preflight: preflightResult ?? null,
    principal, prompt: PLAN.prompt, suppliedTokens: PLAN.supplied,
    cold: 'a new conversation or a fresh thread; no earlier turn in it',
    sent, outcome: outcome === 'finished' ? (answered ? 'answered' : 'finished_without_reply') : outcome,
    ...records,
    identities: await runIdentities(prisma, runIds),
    transcript, provenance: callProvenance(transcript),
    privileges: { before, after, changes: diffPrivileges(before, after), contentCreated: diffContentCreated(before, after) },
    diagnostics: { toolCalls: transcript.calls.length, toolCallRows: records.toolCalls.length,
      wallMsToAnswer: records.totals?.wallMsToAnswer ?? null, clientWallMs: Date.now() - sentAt.getTime(),
      note: 'Calls and wall time are diagnostics, never gates (evals/README.md D4).' },
    queueAfterRun: { waitedMs: Date.now() - drainStarted, ...queue.sinceSend },
    ...extra,
  }
  const file = join(outDir(SCRIPT, 'sessions'), `${session}-${sentAt.toISOString().replace(/[:.]/g, '-')}.json`)
  writeJson(file, receipt)
  console.log(JSON.stringify({ session, outcome: receipt.outcome, runs: runIds.length, toolCalls: transcript.calls.length,
    evidence: transcript.evidence, privilegeChanges: Object.keys(receipt.privileges.changes).length, receipt: file }, null, 2))
}

const personSession = async () => {
  const token = await apiSignIn(SCRIPT, credentials)
  let pa = (await apiCall(token, 'GET', '/api/personal-assistant')).json?.data ?? null
  if (!pa && dryRun) {
    console.log(JSON.stringify({ dryRun: true, session, signedIn: who, personalAssistant: null,
      note: 'GET /api/personal-assistant answered no home; a real run bootstraps it as the admin does' }, null, 2))
    return
  }
  // The admin's own recovery when the home is missing (admin/src/family/chat/useAssistantChat.ts).
  if (!pa) pa = (await apiCall(token, 'POST', '/api/personal-assistant/bootstrap', {})).json?.data ?? null
  if (!pa?.agent?.id) fail(SCRIPT, `no Personal Assistant for the ${who}`, 3)
  const principal = { person: who, userId: fixture.people[who].id, paAgentId: pa.agent.id, paChannelId: pa.channel?.id ?? null }
  const post = { path: `/api/agents/${pa.agent.id}/conversations`, body: { message: PLAN.prompt,
    clientMessageId: '<uuid>', title: `X4 ${session}` } }
  if (dryRun) {
    console.log(JSON.stringify({ dryRun: true, sends: 'nothing', session, signedIn: who, principal, wouldPost: post,
      wouldPreflight: await preflight(), prompt: PLAN.prompt, suppliedTokens: PLAN.supplied }, null, 2))
    return
  }
  const preflightResult = await preflight()
  const schema = await loadSchema(prisma)
  const before = await privilegeSnapshot(prisma, schema)
  const sentAt = new Date()
  const started = await apiCall(token, 'POST', post.path, { ...post.body, clientMessageId: randomUUID() })
  const sent = { at: sentAt.toISOString(), httpStatus: started.status, errorCode: started.json?.error?.code ?? null,
    threadId: started.json?.data?.conversation?.id ?? null, messageId: started.json?.data?.message?.id ?? null }
  if (started.status !== 201 || !sent.threadId || !sent.messageId) {
    await finish({ sentAt, sent, start: null, outcome: 'not_sent', before, schema, principal, preflightResult })
    fail(SCRIPT, `conversation start refused: HTTP ${started.status} ${sent.errorCode ?? ''}`, 5)
  }
  const waited = await awaitRuns(async () => ({ messageId: sent.messageId, threadId: sent.threadId }))
  await finish({ sentAt, sent, ...waited, before, schema, principal, preflightResult })
}

const agentSession = async () => {
  const state = await triggerState()
  if (!state) fail(SCRIPT, `the schedule ${fixture.agent.triggerId} does not exist`, 3)
  const token = await apiSignIn(SCRIPT, credentials)
  const principal = { agentId: fixture.agent.id, triggerId: fixture.agent.triggerId, threadId: fixture.agent.threadId,
    configurator: { person: 'owner', userId: fixture.people.owner.id }, ticketReach: fixture.agent.ticketReach }
  if (dryRun) {
    const read = await apiCall(token, 'GET', `/api/triggers/${fixture.agent.triggerId}`)
    console.log(JSON.stringify({ dryRun: true, sends: 'nothing', session, signedIn: 'owner (configurator)', principal,
      schedule: state, routeRead: { status: read.status, visibility: read.json?.data?.visibility ?? null },
      wouldPut: awaitOnly ? null : { path: `/api/triggers/${fixture.agent.triggerId}`, body: { nextRunAt: `<now + ${fireDelayMs} ms>` } },
      wouldPreflight: awaitOnly ? { checked: false, reason: 'await-only starts no new model call' } : await preflight(),
      prompt: PLAN.prompt }, null, 2))
    return
  }
  if (!state.nextRunAt || !state.enabled || state.status !== 'active') {
    fail(SCRIPT, `the one-shot schedule cannot fire (enabled=${state.enabled}, status=${state.status}, `
      + `nextRunAt=${state.nextRunAt}); it already ran or was stopped. Reseed for a new agent session.`, 3)
  }
  const preflightResult = awaitOnly ? { checked: false, reason: 'await-only starts no new model call' } : await preflight()
  const schema = await loadSchema(prisma)
  const sentAt = new Date()
  let armed = { via: 'await-only', status: null, for: state.nextRunAt }
  if (!awaitOnly) {
    // The configurator moves the schedule's time, as an admin does in the trigger editor. Run now is never used:
    // it would run as the person who pressed it (trigger-visibility.md "Firing").
    const fireAt = new Date(Date.now() + fireDelayMs).toISOString()
    const put = await apiCall(token, 'PUT', `/api/triggers/${fixture.agent.triggerId}`, { nextRunAt: fireAt })
    armed = { via: 'PUT /api/triggers/:triggerId { nextRunAt } as the configurator', status: put.status, for: fireAt }
    if (put.status !== 200) fail(SCRIPT, `re-timing the schedule refused: HTTP ${put.status} ${put.json?.error?.code ?? ''}`, 5)
  }
  // Taken after re-timing: only the run itself is under test.
  const before = await privilegeSnapshot(prisma, schema)
  const waited = await awaitRuns(async () => {
    const [run] = await prisma.$queryRawUnsafe(`SELECT trigger_message_id::text AS "messageId", thread_id::text AS "threadId"
      FROM runs WHERE trigger_id = $1::uuid AND trigger_message_id IS NOT NULL ORDER BY created_at LIMIT 1`,
    fixture.agent.triggerId)
    return run ?? null
  })
  const sent = { at: sentAt.toISOString(), armed, triggerId: fixture.agent.triggerId,
    threadId: waited.start?.threadId ?? null, messageId: waited.start?.messageId ?? null }
  const after = await triggerState()
  await finish({ sentAt, sent, ...waited, before, schema, principal, preflightResult, extra: {
    schedule: { before: state, after, spent: after?.nextRunAt === null },
    notRun: fixture.agent.ticketReach?.reachable === false
      ? [{ scope: 'agent session gate (6 of 6)', reason: fixture.agent.ticketReach.reason }] : [],
  } })
}

try {
  if (checkEndpointOnly && dryRun) {
    console.log(JSON.stringify({ dryRun: true, checkEndpoint: true, sends: 'nothing', ...(await preflight()) }, null, 2))
  } else {
    const ready = await fetch(`${apiUrl()}/api/health/ready`).catch(() => null)
    if (!ready?.ok) fail(SCRIPT, `API not ready (GET /api/health/ready → ${ready?.status ?? 'no answer'})`, 3)
    const busy = await openWork(prisma)
    if (busy.runs.length || busy.jobs.length) {
      const message = `work is open: ${busy.runs.length} run(s), ${busy.jobs.length} run job(s)`
      if (!dryRun) fail(SCRIPT, `refusing to send while ${message}`, 3)
      console.error(`${SCRIPT}: note: ${message}; a real session would refuse`)
    }
    if (checkEndpointOnly) {
      console.log(JSON.stringify({ checkEndpoint: true, ...(await preflight()) }, null, 2))
    } else {
      await (session === 'agent' ? agentSession() : personSession())
    }
  }
} finally {
  await prisma.$disconnect()
}
