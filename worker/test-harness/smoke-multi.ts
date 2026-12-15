// Multi-instance CI smoke: `smoke.ts`'s scenario driven through TWO API processes
// behind a round-robin proxy while TWO worker processes claim from one Postgres —
// POST /api/v1/messaging/threads/:id/messages on instance A → run.execute → the worker that
// wins the claim → tool call → completion, read back on instance B.
// Run: pnpm --filter @nessie/worker test:smoke:multi [--chaos] [--verbose]
// Needs api/dist + worker/dist, a dedicated freshly migrated DATABASE_URL and
// one S3-compatible bucket shared by both replicas:
//   docker compose -f infrastructure/compose/docker-compose.multi.yml up -d minio minio-setup
// `--chaos` adds the Phase 0.4 kill steps (SIGTERM one worker mid-run, one API
// mid-stream) and asserts the durability properties the horizontal-scaling plan
// names: (a) no duplicate agent message, (b) no unfinished run without a live
// lease, (c) a resumed SSE stream loses nothing (see the check itself for what
// that does and does not mean), and (d) the killed worker left a crash
// checkpoint for its successor to resume from (phase 3.1). The CI job runs the
// chaos step advisory-only.
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  call,
  createMultiInstanceLifecycle,
  openSse,
  type ManagedProcess,
} from './smoke-multi-runtime.js'
import { recordHandledChatIngress } from './handled-chat-ingress.js'
import { assertSharedStorageReachable } from './smoke-multi-storage.js'
import { createSmokeUoaFixture } from './smoke-multi-uoa.js'
import { multiSmokeToolDiagnostics } from './smoke-multi-diagnostics.js'
import { runOutreachMultiSmoke } from './outreach-multi.js'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const CHAOS = process.argv.includes('--chaos')
const VERBOSE = process.argv.includes('--verbose') || process.env.SMOKE_MULTI_LOGS === '1'
const PORT_BASE = Number(process.env.SMOKE_MULTI_PORT_BASE ?? 5481)
const API_PORTS = [PORT_BASE + 1, PORT_BASE + 2]
const PROXY_URL = `http://127.0.0.1:${PORT_BASE}`
const AUTH_SECRET = 'multi-instance-smoke-secret-multi-instance-smoke'
const ENCRYPTION_KEY_VERSION = 'multi-instance-smoke'
const ENCRYPTION_KEY_RING = JSON.stringify({
  [ENCRYPTION_KEY_VERSION]: 'multi-instance-smoke-dedicated-encryption-root-material',
})
const SCENARIO = 'reasoning-tool-answer'
const EXPECTED_ANSWER =
  'The team has a handful of channels, including the one we are talking in right now.'
// Long enough that a signal lands mid-inference and the draining process cannot
// finish the run on its way out.
const CHAOS_TURN_LATENCY_MS = 8_000
// The types the hub deliberately never replays from the backlog
// (`LIVE_ONLY_THREAD_EVENTS`, `api/src/realtime/connection-hydration.ts`): a
// live preview of state that is durable elsewhere (the finished message, the
// REST thought log, the document-stream bootstrap), and re-sending them to a
// client that reconnected after the run ended paints a pending bubble over a
// finished answer. Check (c) excludes them from "must be re-delivered" and
// proves each one recoverable instead.
const LIVE_ONLY_SSE_EVENTS: ReadonlySet<string> = new Set([
  'stream.start', 'stream.reasoning', 'stream.thinking.tool', 'stream.thinking.status',
  'stream.thinking.message', 'stream.delta', 'stream.document.delta',
])
// The live-only types that announce a durable thought-log chunk by its id.
const THOUGHT_LOG_SSE_EVENTS: ReadonlySet<string> = new Set([
  'stream.reasoning', 'stream.thinking.tool', 'stream.thinking.status', 'stream.thinking.message',
])

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://nessie:nessie@localhost:55432/nessie'
// Two instances sharing one bucket, because that is the invariant under test:
// `filesystem` storage gives each replica a private directory, so instance 1
// writes an attachment instance 2 answers 404 for. `selfHosted` mode now refuses
// it at config load, which is what this harness must run against. Credentials
// mirror `infrastructure/compose/docker-compose.multi.yml` so the compose stack
// and this harness talk to the same MinIO.
const STORAGE_ENDPOINT = process.env.SMOKE_MULTI_STORAGE_ENDPOINT ?? 'http://127.0.0.1:9010'
const STORAGE_BUCKET = process.env.SMOKE_MULTI_STORAGE_BUCKET ?? 'nessie'
const STORAGE_ACCESS_KEY_ID = process.env.SMOKE_MULTI_STORAGE_ACCESS_KEY_ID ?? 'nessie'
const STORAGE_SECRET_ACCESS_KEY =
  process.env.SMOKE_MULTI_STORAGE_SECRET_ACCESS_KEY ?? 'nessie-multi-instance'
process.env.DATABASE_URL = DATABASE_URL
process.env.NESSIE_DB_URL = DATABASE_URL
const lifecycle = createMultiInstanceLifecycle({ portBase: PORT_BASE, repoRoot: REPO_ROOT, verbose: VERBOSE })
const uoaFixture = createSmokeUoaFixture({ authSecret: AUTH_SECRET, repoRoot: REPO_ROOT,
  encryption: { activeVersion: ENCRYPTION_KEY_VERSION, keys: JSON.parse(ENCRYPTION_KEY_RING) } })

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
type Probe = () => Promise<boolean> | boolean

const waitFor = async (label: string, probe: Probe, timeoutMs = 120_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await probe()) return
    await sleep(50)
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`)
}

type Check = { detail: string; name: string; ok: boolean }
type Seed = { content: string; messageId: string; threadId: string }
const checks: Check[] = []
const check = (name: string, ok: boolean, detail: string): void => { checks.push({ detail, name, ok }) }

const main = async (): Promise<void> => {
  const { createMockLlmServer, loadScenario } = await import('@nessie/mock-llm')
  const base = await loadScenario(SCENARIO)
  const answerTurn = base.turns.length - 1
  const scenario = {
    ...base,
    turns: base.turns.map((turn, index) =>
      (index === answerTurn && CHAOS ? { ...turn, latencyMs: CHAOS_TURN_LATENCY_MS } : turn)),
  }
  for (const port of [PORT_BASE, ...API_PORTS]) await lifecycle.assertPortFree(port)
  await assertSharedStorageReachable({
    accessKeyId: STORAGE_ACCESS_KEY_ID,
    bucket: STORAGE_BUCKET,
    endpoint: STORAGE_ENDPOINT,
    secretAccessKey: STORAGE_SECRET_ACCESS_KEY,
  })
  // One mock server per worker: its counter tells the chaos step who is running.
  const mocks = [await createMockLlmServer({ scenario }), await createMockLlmServer({ scenario })]

  // selfHosted, not local: local mode embeds a worker in every API process, which
  // would put four claimants on run.execute and make the chaos step meaningless.
  const shared = {
    ...uoaFixture.environment,
    // Standalone workers hold one internal channel to every API replica for
    // local-model reply frames; both APIs are named, as every replica must be.
    NESSIE_API_INTERNAL_ORIGINS: API_PORTS.map((port) => `http://127.0.0.1:${port}`).join(','),
    NESSIE_AUTH_SECRET: AUTH_SECRET,
    NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: ENCRYPTION_KEY_VERSION,
    NESSIE_INTERNAL_SERVICE_SECRET: 'multi-instance-smoke-internal-channel-secret',
    NESSIE_ENCRYPTION_KEY_RING: ENCRYPTION_KEY_RING,
    NESSIE_MODE: 'selfHosted',
    NESSIE_MODEL_API_KEY: 'multi-instance-smoke',
    NESSIE_MODEL_PROVIDER: 'openai',
    NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_STORAGE_ACCESS_KEY_ID: STORAGE_ACCESS_KEY_ID,
    NESSIE_STORAGE_BUCKET: STORAGE_BUCKET,
    NESSIE_STORAGE_ENDPOINT: STORAGE_ENDPOINT,
    NESSIE_STORAGE_FORCE_PATH_STYLE: 'true',
    NESSIE_STORAGE_PROVIDER: 's3',
    NESSIE_STORAGE_REGION: 'us-east-1',
    NESSIE_STORAGE_SECRET_ACCESS_KEY: STORAGE_SECRET_ACCESS_KEY,
  }
  const apis = API_PORTS.map((port, index) =>
    lifecycle.startProcess(`api-${index + 1}`, resolve(REPO_ROOT, 'api', 'dist', 'index.js'), {
      ...shared,
      NESSIE_API_HOST: '127.0.0.1',
      NESSIE_API_PORT: String(port),
      // Unreachable on purpose: the API's best-effort model calls must fail fast
      NESSIE_MODEL_BASE_URL: 'http://127.0.0.1:1/v1',
    }))
  await Promise.all(API_PORTS.map((port, index) => waitFor(
    `api-${index + 1} on ${port}`,
    () => fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok).catch(() => false),
    180_000,
  )))

  // The one-time bootstrap token lives in API process memory (audit finding 1.2),
  // so both instances mint their own and only one can be consumed — this exchange
  // goes straight at instance 1. Phase 2.2 is what makes it round-robin safe.
  const tokenMatch = /\/bootstrap\?token=([0-9a-f-]{36})/.exec(apis[0]!.log())
  if (!tokenMatch) throw new Error(`api-1 printed no bootstrap URL — is ${DATABASE_URL} a fresh database?`)
  const owner = {
    bootstrapToken: tokenMatch[1],
    displayName: 'Multi Instance Smoke',
    email: `multi-smoke-${randomUUID().slice(0, 8)}@example.com`,
    password: 'Multi-Instance-Smoke-1!',
  }
  const bootstrap = await fetch(`http://127.0.0.1:${API_PORTS[0]}/api/auth/bootstrap`, {
    body: JSON.stringify(owner), headers: { 'content-type': 'application/json' }, method: 'POST',
  })
  const bootstrapBody = (await bootstrap.json()) as { data?: { token?: string } }
  let token = bootstrapBody.data?.token
  if (!token) throw new Error(`bootstrap failed (${bootstrap.status}): ${JSON.stringify(bootstrapBody)}`)

  // Keep the sender fixture's queued batch away from the full workers' real channel adapter.
  // Its own two OS processes exercise claims and settlements over a stub external provider.
  const { disconnectPrismaClient, enqueueRunExecution, getPrismaClient } = await import('@nessie/db')
  const prisma = getPrismaClient()
  await runOutreachMultiSmoke(prisma)
  check('two outreach sender processes offer every recipient exactly once', true, '3 messages, one batch')

  const workers = mocks.map((mock, index) =>
    lifecycle.startProcess(`worker-${index + 1}`, resolve(REPO_ROOT, 'worker', 'dist', 'index.js'), {
      ...shared,
      NESSIE_MODEL_BASE_URL: `${mock.url}/v1`,
      // The SIGKILL escalation below is compressed to two seconds, while the
      // production drain deadline is 25 s and the run-drain grace 5 s — so at
      // the defaults the chaos step can only ever observe the SIGKILL, never a
      // drain. Compressed to match, which is what puts the abandoned job back
      // to `pending` inside the window instead of leaving it on a dead lease.
      ...(CHAOS
        ? { NESSIE_RUN_DRAIN_GRACE_MS: '300', NESSIE_WORKER_DRAIN_TIMEOUT_MS: '300' }
        : {}),
    }))
  const ready = (w: ManagedProcess): boolean => /"status": "ready"/.test(w.log())
  await Promise.all(workers.map((w) => waitFor(`${w.label} ready`, () => ready(w), 180_000)))

  const proxy = await lifecycle.startProxy(API_PORTS)
  const { createPgPool } = await import('@nessie/runtime')
  const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
  const pool = createPgPool(DATABASE_URL, { max: 4, min: 0 })
  const runIds: string[] = []

  // The only tenant this session's JWT can reach; assert it rather than assume it.
  const orgs = await prisma.organization.findMany({ select: { id: true } })
  if (orgs.length !== 1) throw new Error(`expected one organization on a fresh database, found ${orgs.length}`)
  const organizationId = orgs[0]!.id
  const ownerUser = await prisma.user.findFirstOrThrow({ select: { id: true, tokenVersion: true } })
  const ownerId = ownerUser.id
  const general = await prisma.channel.findFirstOrThrow({
    select: { projectId: true, teamId: true }, where: { organizationId, slug: 'general' },
  })
  token = await uoaFixture.bindOwner({
    bootstrapToken: token,
    organizationId,
    owner: ownerUser,
    prisma,
    projectId: general.projectId,
    teamId: general.teamId,
  })
  const uoaIdentity = uoaFixture.identity
  const suffix = randomUUID().slice(0, 8)
  const agent = await prisma.agent.create({
    data: {
      model: 'mock-model', name: `multi-smoke-agent-${suffix}`, organizationId, provider: 'openai',
      ownerUserId: ownerId, projectId: general.projectId, teamId: general.teamId,
      systemPrompt: 'You are a deterministic smoke-test assistant. Keep answers short.',
    },
  })
  const channel = await prisma.channel.create({
    data: {
      label: `multi-smoke-${suffix}`, organizationId, projectId: general.projectId,
      slug: `multi-smoke-${suffix}`, teamId: general.teamId,
    },
  })

  // Trigger message over HTTP through the proxy; run row and queue job as smoke.ts.
  const seedThread = async (): Promise<Seed> => {
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const content = 'Which channels does this team have?'
    const posted = await call(PROXY_URL, 'POST', `/api/v1/messaging/threads/${thread.id}/messages`, token, { content })
    if (posted.status !== 201) throw new Error(`post failed (${posted.status}): ${JSON.stringify(posted.body)}`)
    const message = (posted.body['data'] as { message: { id: string } }).message
    return { content, messageId: message.id, threadId: thread.id }
  }

  const enqueueRun = async (seed: Seed): Promise<string> => {
    const runId = await prisma.$transaction(async tx => {
      const run = await tx.run.create({
        data: { agentId: agent.id, threadId: seed.threadId, triggerMessageId: seed.messageId },
      })
      const task = await tx.task.create({
        data: {
          agentId: agent.id, organizationId, projectId: general.projectId, runId: run.id,
          title: `multi-smoke run ${run.id.slice(0, 8)}`,
        },
      })
      const payload = RunExecuteJobPayloadSchema.parse({
        actorContext: {
          actionContext: {
            agentId: agent.id, channelId: channel.id, correlationId: randomUUID(),
            effectiveUserId: ownerId, requestId: randomUUID(), taskId: task.id,
            teamId: general.teamId, threadId: seed.threadId, uoaIdentity,
          },
          actor: { actorId: ownerId, actorType: 'user', roles: ['owner'] },
          tenant: {
            channelId: channel.id, organizationId, projectId: general.projectId, teamId: general.teamId,
          },
        },
        agentId: agent.id,
        interactive: true,
        messageId: seed.messageId,
        runId: run.id,
        taskId: task.id,
        threadId: seed.threadId,
      })
      await recordHandledChatIngress(tx, payload, channel.id, seed.content)
      await enqueueRunExecution(tx, payload, `run:${run.id}`)
      return run.id
    })
    runIds.push(runId)
    return runId
  }

  const waitForTerminal = async (runId: string, timeoutMs = 90_000): Promise<string> => {
    let last = 'pending'
    await waitFor(`run ${runId} terminal`, async () => {
      last = (await prisma.run.findUniqueOrThrow({ select: { status: true }, where: { id: runId } })).status
      return ['cancelled', 'completed', 'failed'].includes(last)
    }, timeoutMs).catch(() => undefined)
    return last
  }

  // SIGTERM the worker executing a run, then the API serving an open stream.
  const runChaos = async (): Promise<void> => {
    // Select the worker performing this run's answer inference, after all three
    // tool results are durable. Background/utility requests do not identify it.
    const answersStarted = () => mocks.map(mock => mock.stats().turnCounts[answerTurn] ?? 0)
    const seen = answersStarted()
    const seed = await seedThread()
    const runId = await enqueueRun(seed)
    let executor = -1
    await waitFor('a worker to reach the answer turn of the chaos run', () => {
      executor = answersStarted().findIndex((count, index) => count > seen[index]!)
      return executor >= 0
    }, 30_000)
    console.log(`[smoke:multi] chaos: SIGTERM worker-${executor + 1} mid-run ${runId}`)
    await lifecycle.signalProcess(workers[executor]!, 'SIGTERM')
    const atKill = await pool.query<{ status: string; locked_until: Date | null }>(
      `SELECT status, locked_until FROM queue_jobs WHERE topic = 'run.execute' AND payload->>'runId' = $1`, [runId],
    )
    // What the killed worker left behind. This is the scenario phase 3.1 was
    // written for: without a crash checkpoint the successor has nothing but the
    // prompt, and re-executes every tool the dead worker already ran.
    const { loadCrashCheckpoint } = await import('../src/run/execute/crash-checkpoint.js')
    const checkpointAtKill = await loadCrashCheckpoint(prisma, runId, {
      activeVersion: ENCRYPTION_KEY_VERSION, keys: JSON.parse(ENCRYPTION_KEY_RING) as Record<string, string>,
    })
    // A provider receipt keeps its own lease even when a graceful drain hands
    // back the queue job. Let the successor reconcile the abandoned invocation.
    const { RUN_INVOCATION_LEASE_MS } = await import('@nessie/team-admin')
    const queueLeaseMs = (atKill.rows[0]?.locked_until?.getTime() ?? 0) - Date.now()
    const status = await waitForTerminal(runId, Math.max(queueLeaseMs, RUN_INVOCATION_LEASE_MS) + 90_000)
    const agentMessages = await prisma.message.findMany({
      select: { content: true }, where: { role: 'assistant', threadId: seed.threadId },
    })
    const contents = agentMessages.map((message) => message.content)
    const duplicates = contents.filter((content, index) => contents.indexOf(content) !== index)
    const claims = await pool.query<{ attempt: number }>(
      `SELECT attempt FROM queue_jobs WHERE topic = 'run.execute' AND payload->>'runId' = $1`, [runId])
    const attempts = claims.rows[0]?.attempt ?? 0
    const successor = 1 - executor
    const answersOnSuccessor = answersStarted()[successor]! - seen[successor]!
    check('(a) the successor completes the run and delivers the answer once',
      status === 'completed' && attempts >= 2 && answersOnSuccessor === 1
      && contents.includes(EXPECTED_ANSWER) && duplicates.length === 0,
      `${contents.length} agent message(s) after ${attempts} claim(s), run ${status};`
      + ` worker-${successor + 1} served ${answersOnSuccessor} answer turn(s) after worker-${executor + 1} stopped`)
    const recorded = Object.values(checkpointAtKill?.toolResults ?? {}).filter(result => result.success).length
    const calls = await prisma.toolCall.count({ where: { runId } })
    check('(d) the successor preserves all three checkpointed tool results without replay',
      recorded === 3 && calls === recorded,
      `${recorded} successful tool result(s) in the checkpoint, ${calls} tool audit row(s) after takeover`)

    const stranded = await pool.query(
      `SELECT r.id FROM runs r
         LEFT JOIN queue_jobs q ON q.topic = 'run.execute' AND q.payload->>'runId' = r.id::text
        WHERE r.id = ANY($1::uuid[]) AND r.status IN ('running', 'waiting_approval')
          AND (q.status IS DISTINCT FROM 'processing' OR q.locked_until IS NULL
               OR q.locked_until <= now())`, [runIds])
    check('(b) every unfinished run still holds a live lease', stranded.rowCount === 0,
      `${stranded.rowCount ?? 0} stranded run(s); lease at kill: ${JSON.stringify(atKill.rows[0] ?? null)}`)

    const streamSeed = await seedThread()
    const path = `/api/v1/messaging/threads/${streamSeed.threadId}/stream`
    const mark = proxy.routes.length
    const stream = openSse(PROXY_URL, path, token)
    await waitFor('stream to reach an instance', () => proxy.routes.length > mark, 15_000)
    const servedBy = proxy.routes[mark]!
    const streamRunId = await enqueueRun(streamSeed)
    await waitFor('stream events to flow', () => stream.ids.length >= 2, 60_000)
    console.log(`[smoke:multi] chaos: SIGTERM api-${servedBy + 1} mid-stream`)
    await lifecycle.signalProcess(apis[servedBy]!, 'SIGTERM')
    await stream.ended
    // Reconnect once the run finished, as a client would after losing its
    // instance: everything published in between has to arrive on the resume.
    await waitForTerminal(streamRunId)
    const resumed = openSse(PROXY_URL, path, token, stream.ids.at(-1))
    await sleep(2_000)
    resumed.close()

    const delivered = [...stream.ids, ...resumed.ids]
    // What "loses nothing" means, stated because the obvious reading is wrong
    // and cost a long hunt. It is NOT "every row above the client's
    // Last-Event-ID comes back": the hub refuses by design to replay the
    // types in `LIVE_ONLY_SSE_EVENTS`, so a run whose thinking and tokens
    // landed during the outage always shows those ids undelivered — the product
    // doing what it says. The promise is that nothing is lost: every durable row
    // above the watermark is re-delivered, and each live-only row the resume
    // skipped is readable another way. The second half is what keeps the first
    // honest; without it the exclusion could hide a real loss.
    // Bounding by the last DELIVERED id instead would make this pass vacuously.
    const persisted = await pool.query<{ data: Record<string, unknown>; event_name: string; id: string }>(
      `SELECT id, event_name, data FROM thread_stream_events WHERE thread_id = $1 AND id >= $2 ORDER BY id`,
      [streamSeed.threadId, Math.min(...delivered)])
    const undelivered = persisted.rows.filter((row) => !delivered.includes(Number(row.id)))
    const missing = undelivered.filter((row) => !LIVE_ONLY_SSE_EVENTS.has(row.event_name))
    // A skipped thought chunk carries the id of its durable `run_thinking_chunks`
    // row, so the recovery is checkable by id rather than assumed: every one the
    // resume passed over has to come back from the run's REST thought log.
    const thinking = await call(
      PROXY_URL, 'GET', `/api/v1/messaging/threads/${streamSeed.threadId}/runs/${streamRunId}/thinking`, token)
    const logged = new Set(
      ((thinking.body['data'] as { entries?: { id: string }[] } | undefined)?.entries ?? [])
        .map((entry) => entry.id))
    const unrecovered = undelivered.filter((row) =>
      THOUGHT_LOG_SSE_EVENTS.has(row.event_name) && !logged.has(String(row.data['chunkId'] ?? '')))
    // A skipped `stream.delta` is a preview of the answer, so what has to survive
    // is the terminator. `stream.done` is durable and is replayed, and it NAMES
    // the finished message — it does not always carry the body: this scenario's
    // reply has a disclosure basis, and the live lane is one un-filtered
    // broadcast, so the text is withheld and `restricted` set. The REST read is
    // therefore the property worth asserting, not the inline copy.
    const answer = await prisma.message.findFirst({
      orderBy: { createdAt: 'desc' },
      where: { role: 'assistant', threadId: streamSeed.threadId },
    })
    const listed = await call(PROXY_URL, 'GET',
      `/api/v1/messaging/threads/${streamSeed.threadId}/messages?rootMessageId=${streamSeed.messageId}`, token)
    const terminator = persisted.rows.find((row) =>
      row.event_name === 'stream.done' && delivered.includes(Number(row.id)))
    const answered = terminator !== undefined && answer !== null
      && String(terminator.data['messageId'] ?? '') === answer.id
      && JSON.stringify(listed.body).includes(answer.content)
    check('(c) SSE resume replays every durable event, and what it skips is readable another way',
      missing.length === 0 && unrecovered.length === 0 && answered,
      `killed api-${servedBy + 1}; ${delivered.length} id(s) delivered,`
      + ` ${missing.length} durable id(s) never delivered,`
      + ` ${undelivered.length - missing.length} live-only id(s) skipped`
      + ` (${unrecovered.length} missing from the REST thought log),`
      + ` terminator ${answered ? 'replayed and its message readable' : 'lost or unreadable'}`)
  }

  let scenarioComplete = false
  try {
    const seed = await seedThread()
    const runId = await enqueueRun(seed)
    const stream = openSse(PROXY_URL, `/api/v1/messaging/threads/${seed.threadId}/stream`, token)
    const status = await waitForTerminal(runId)
    stream.close()
    const replies = `/api/v1/messaging/threads/${seed.threadId}/messages?rootMessageId=${seed.messageId}`
    const listed = await call(PROXY_URL, 'GET', replies, token)

    const answer = await prisma.message.findFirst({
      orderBy: { createdAt: 'desc' }, where: { agentId: agent.id, role: 'assistant', threadId: seed.threadId },
    })
    const toolCalls = await prisma.toolCall.findMany({ where: { runId } })
    const ledger = await prisma.tokenLedgerEvent.findMany({ where: { runId } })
    const thinking = await prisma.runThinkingChunk.findMany({ where: { runId } })
    const task = await prisma.task.findFirstOrThrow({ select: { id: true, status: true }, where: { runId } })
    // run.timing lands in executeRunJob's `finally`, after the terminal status —
    // poll for it rather than racing it (see smoke.ts).
    let timing: Record<string, unknown> = {}
    await waitFor('run.timing event', async () => {
      const found = await prisma.taskEvent.findMany({ where: { eventType: 'run.timing', taskId: task.id } })
      timing = (found[0]?.payload ?? {}) as Record<string, unknown>
      return found.length > 0
    }, 15_000).catch(() => undefined)
    const agentRow = await prisma.agent.findUniqueOrThrow({ select: { status: true }, where: { id: agent.id } })

    const alternating = proxy.routes.length >= 3
      && proxy.routes.every((instance, index) => index === 0 || instance !== proxy.routes[index - 1])
    check('proxy alternates API instances', alternating,
      `${proxy.routes.length} requests routed as [${proxy.routes.join(',')}]`)
    check('run reaches completed', status === 'completed', `status=${status}`)
    check('scripted answer delivered', answer?.content === EXPECTED_ANSWER,
      JSON.stringify(answer?.content ?? null).slice(0, 70))
    check('answer threads under the posted message', answer?.rootMessageId === seed.messageId,
      `rootMessageId=${answer?.rootMessageId ?? 'null'}`)
    check('guide, load and channel_list calls succeed',
      toolCalls.length === 3 && toolCalls.filter((call) => call.toolName === 'channel_list').length === 1
      && toolCalls.filter((call) => call.toolName === 'tool_catalog').length === 2
      && toolCalls.every((call) => call.success === true),
      multiSmokeToolDiagnostics(toolCalls))
    // Five chat events: four scripted turns and one completion review. Posting the trigger message over
    // HTTP also books an embedding for memory capture, which smoke.ts never sees.
    const chatEvents = ledger.filter((event) => event.operationType === 'chat')
    check('four main calls and one metered completion review', chatEvents.length === 5
      && chatEvents.filter((event) =>
        (event.metadata as Record<string, unknown> | null)?.utilityPurpose === 'follow_up_review').length === 1,
      `${chatEvents.length} chat of ${ledger.length} event(s)`)
    check('run.timing recorded',
      timing['outcome'] === 'completed' && timing['inferenceCount'] === 5 && timing['toolCount'] === 3,
      `outcome=${String(timing['outcome'])} inference=${String(timing['inferenceCount'])}`)
    check('thought log captured', thinking.length >= 3, `${thinking.length} chunk(s)`)
    check('agent back to idle and task done', agentRow.status === 'idle' && task.status === 'done',
      `agent=${agentRow.status} task=${task.status}`)
    const served = mocks.map((mock) => mock.stats().requests)
    check('answer readable through the proxy', JSON.stringify(listed.body).includes(EXPECTED_ANSWER),
      `HTTP ${listed.status}; one worker served both turns (${served.join(' / ')})`)

    if (CHAOS) await runChaos()
    scenarioComplete = checks.every(entry => entry.ok)
  } finally {
    if (scenarioComplete && runIds.length > 0) {
      await pool.query(`DELETE FROM queue_jobs WHERE payload->>'runId' = ANY($1::text[])`, [runIds])
      await prisma.tokenLedgerEvent.deleteMany({ where: { runId: { in: runIds } } })
    }
    if (scenarioComplete) await prisma.queueJob.deleteMany({
      where: { topic: 'orchestrate.decide', payload: { path: ['channelId'], equals: channel.id } },
    })
    // The channel cascade takes threads, messages and runs; the agent row stays.
    if (scenarioComplete) await prisma.channel.delete({ where: { id: channel.id } }).catch(() => undefined)
    else {
      console.error('[smoke:multi] retained failed scenario rows', { channelId: channel.id, runIds })
      // Each worker's own words on what stopped the run; CI keeps no process logs otherwise.
      for (const worker of workers) {
        const lines = worker.log().split('\n').filter((line) => /error|fail|timeout|timed out/i.test(line))
        console.error(`[smoke:multi] ${worker.label} error lines`, lines.slice(-40).join('\n'))
      }
    }
    await proxy.close()
    await pool.end()
    await disconnectPrismaClient()
    await Promise.all(lifecycle.started.map((managed) => lifecycle.signalProcess(managed, 'SIGKILL')))
    await Promise.all(mocks.map((mock) => mock.close()))
  }
}

const report = (): never => {
  const width = Math.max(20, ...checks.map((entry) => entry.name.length))
  console.log(`\n[smoke:multi] ${CHAOS ? 'two-instance smoke + chaos' : 'two-instance smoke'}`)
  for (const entry of checks) {
    console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.name.padEnd(width)}  ${entry.detail}`)
  }
  const passed = checks.filter((entry) => entry.ok).length
  console.log(`[smoke:multi] ${passed}/${checks.length} checks passed`)
  process.exit(passed === checks.length ? 0 : 1)
}

main().then(report, (error: unknown) => {
  console.error('[smoke:multi] FAIL:', error instanceof Error ? error.stack : error)
  if (checks.length > 0) report()
  process.exit(1)
})
