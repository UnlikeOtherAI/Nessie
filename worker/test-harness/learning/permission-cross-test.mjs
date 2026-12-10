// Run with node --import tsx. Both database URLs must name this disposable
// fixture on loopback. The evidence directory must be new.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { observeHandlers, startScriptedTransport, verifyCaptures } from './permission-observers.mjs'
const Fastify = createRequire(new URL('../../../api/package.json', import.meta.url))('fastify')

const writer = new URL(process.env.DATABASE_URL)
const reader = new URL(process.env.ADMISSION_OBSERVER_DATABASE_URL)
assert.ok(writer.host === reader.host && writer.pathname === reader.pathname && writer.username !== reader.username)
assert.ok([writer, reader].every(u => u.hostname === '127.0.0.1' && !u.search
  && u.pathname.startsWith('/nessie_p6_') && u.protocol === 'postgresql:'))
const dir = resolve(process.argv[2])
const destinationOnly = process.argv[3] === '--ticket-destination'
assert.ok(destinationOnly || process.argv.length === 3, 'Unknown cross-test selection')
mkdirSync(dir)
const save = (name, value) => writeFileSync(join(dir, name + '.json'), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const sha = content => createHash('sha256').update(content).digest('hex')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const store = new PrismaClient({ datasourceUrl: reader.href })
const [clock] = await store.$queryRaw`SELECT current_setting('TimeZone') AS zone,
  current_setting('transaction_read_only') AS ro, has_table_privilege(current_user,'runs','INSERT') AS writable`
assert.deepEqual(clock, { zone: 'America/Los_Angeles', ro: 'on', writable: false })
process.env.NESSIE_MODEL_PROVIDER = 'openai'
process.env.NESSIE_MODEL_API_KEY = 'fixture-only'
process.env.OPENAI_API_KEY = 'fixture-only'
process.env.NESSIE_DB_URL = writer.href
process.env.NESSIE_MODEL_BASE_URL = 'http://127.0.0.1:1/v1'
const { startMockModel } = await import('./mock-model.js')
let label = 'setup'
let record
const transport = await startScriptedTransport(startMockModel, (kind, data) => record(kind, { label, ...data }), writer)
const { model } = transport
assert.equal(model.url, process.env.NESSIE_MODEL_BASE_URL)
const { startLearningHarness } = await import('./harness.js')
const { armSpec } = await import('./arms.js')
const { fixtureById } = await import('./fixtures/index.js')
const { seedArmOrganization } = await import('./seed.js')
const { consolidateEpisodes, replayEpisode, saveProcedureThroughAgent } = await import('./episodes.js')
const { forgetWithResumeProbe } = await import('./forget-resume.js')
const { createRunContextController } = await import('../../src/run/execute/context-controller.js')
const { runHeldOut } = await import('./heldout.js')
const { executeRunJob } = await import('../../src/run/execute/run-job.js')
const { executeRunMemoryConsolidationJob } = await import('../../src/run/memory-consolidation.js')
const { runMemoryReadTool } = await import('../../src/run/pa-tools/memory-read.js')
const { runTicketCommentAddTool, runTicketCommentListTool } = await import('../../src/run/pa-tools/ticket-comments.js')
const observers = await observeHandlers(dir, [
  ['run-handler', executeRunJob, '({runId:payload.runId,attempt:queueAttempt.attempt,actorId:payload.actorContext.actor.actorId})'],
  ['consolidation-handler', executeRunMemoryConsolidationJob, '({runId:payload.runId})'],
  ['memory-read-handler', runMemoryReadTool, '({runId:context.runContext.run.id,memoryId:input.id})'],
  ['context-controller', createRunContextController, '({runId:payload.runId})'],
  ...(destinationOnly ? [
    ['ticket-add-handler', runTicketCommentAddTool, '({runId:context.run.id,ticketId:input.ticketId})'],
    ['ticket-list-handler', runTicketCommentListTool, '({runId:context.run.id,ticketId:input.ticketId})'],
  ] : []),
])
record = observers.log
const harness = await startLearningHarness({ mode: 'mock', model, lexicalOnly: true })
const ctx = harness.context
const db = ctx.prisma
const app = Fastify()
async function exercise() {
  const fixture = fixtureById('NF-01')
  const baseArm = armSpec('L3')
  const arm = { ...baseArm, toolPolicy: { ...baseArm.toolPolicy, memory_save: true } }
  const org = await seedArmOrganization(db, { fixture, arm, repeat: 1 })
  const { organizationId, projectId, teamId, userId, agentId, channelId } = org.scope
  await db.project.update({ where: { id: projectId }, data: { teamId } })
  await db.channel.update({ where: { id: channelId }, data: { visibility: 'protected' } })
  const dest = await db.channel.create({ data: { organizationId, projectId, teamId, label: 'P6 review',
    slug: 'p6-review', visibility: 'protected', members: { create: { userId } } } })
  await db.agentBinding.create({ data: { channelId: dest.id, agentId } })
  const { prepareLocalFixtureActor } = await import('../local-human-authority.js')
  const { isAgentAccessibleToActor } = await import('@nessie/runtime')
  const { registerAgentMemoryRoutes } = await import('../../../api/src/routes/agent-memories.js')
  const { registerTicketComparator, exerciseTicketQuote } = await import('./permission-ticket-quote.mjs')
  const token = randomUUID()
  const actors = new WeakMap()
  app.addHook('onRequest', async (req, reply) => {
    if (req.headers.authorization !== 'Bearer ' + token) return reply.code(401).send()
    const actor = await prepareLocalFixtureActor(db, { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
      tenant: { organizationId, projectId, teamId }, actionContext: { effectiveUserId: userId, requestId: randomUUID() } })
    actors.set(req, actor)
  })
  registerAgentMemoryRoutes(app, { requireActorContext: req => actors.get(req),
    isAgentAccessibleToActor: (actor, id) => isAgentAccessibleToActor(db, actor, id),
    memories: { client: null, connection: null, prisma: db, pool: ctx.pool } })
  registerTicketComparator(app, ctx, actors)
  const [{ now }] = await store.$queryRaw`SELECT clock_timestamp() AS now`
  const end = new Date(+now + 90_000)
  const scope = { database: writer.pathname.slice(1), sourceRevision: revision, organizationId, teamId,
    channelIds: [channelId, dest.id], start: now.toISOString(), end: end.toISOString() }
  save('scope', scope)
  const owner = { organizationId, teamId, projectId, userId, agentId, source: channelId, destination: dest.id }
  const ticketRequest = (method, id, payload) => app.inject({ method, url: '/api/tasks/' + id + '/comments', payload,
    headers: { authorization: 'Bearer ' + token } })
  const collect = async () => {
    await delay(Math.max(0, +end - Date.now() + 100))
    execFileSync(process.execPath, ['api/test/fixtures/capture-permission-admissions.mjs',
      join(dir, 'scope.json'), join(dir, 'admissions.json')], { env: { ...process.env, DATABASE_URL: reader.href } })
  }
  if (destinationOnly) {
    const { exerciseTicketDestination, verifyDestinationStarts } = await import('./permission-ticket-destination.mjs')
    const inventory = await exerciseTicketDestination({ ctx, store, org, destination: dest.id, fixture, arm, save,
      request: ticketRequest, setLabel: name => { label = name } })
    await collect()
    verifyDestinationStarts(inventory, JSON.parse(readFileSync(join(dir, 'admissions.json'), 'utf8')).records,
      readFileSync(join(dir, 'execution.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s)), owner)
    console.log('P6 compared native ticket writes before and after destination membership withdrawal.')
    return
  }
  save('plan', { owner, fixture: 'NF-01', cases: ['allow', 'withdraw-source-membership'],
    read: ['HTTP 200 and exact body then 404', 'memory_read exact body then unavailable'],
    ticket: ['One native comment per entitled surface', 'Remove only ticket_comment_add from the delegate',
      'The human session retains native write permission. The API denial stays open.'],
    admission: 'run created by seedRun, admitConversationMessage called afterward, direct executeRunJob attempt 1' })
  label = 'replay'
  const episode = await replayEpisode(ctx, org, fixture, fixture.episodes[0])
  label = 'save-procedure'
  const saved = await saveProcedureThroughAgent(ctx, org, fixture,
    { id: 'P6-save', content: 'Sort the synthetic review cards by their printed number.' })
  const savedRows = await store.thought.findMany({ where: { organizationId,
    metadata: { path: ['source_run_id'], equals: saved.runId } }, select: { id: true, content: true, audienceId: true } })
  save('memory-saving-turn', { runId: saved.runId, effects: savedRows })
  assert.ok(savedRows.some(row => row.audienceId === channelId && row.content.includes('printed number')))
  label = 'consolidate'
  // NF-01 normally scripts an extraction that may be published to the team.
  // This variant scripts a room-only procedure before the real writer files it.
  const roomModel = { ...model, setUtilityAnswer(text) {
    if (!text) return model.setUtilityAnswer(text)
    const output = JSON.parse(text)
    for (const candidate of output.candidates) candidate.usableInFrontOfOthers = false
    model.setUtilityAnswer(JSON.stringify(output))
  } }
  await consolidateEpisodes({ ...ctx, model: roomModel }, fixture, [episode], { cache: new Map(), key: 'p6' })
  const lesson = await store.thought.findFirstOrThrow({ where: { organizationId, ownerId: agentId, deletedAt: null,
    audienceType: 'channel', audienceId: channelId,
    metadata: { path: ['learning','kind'], equals: 'procedure' } } })
  const pin = { id: lesson.id, revisionId: 'learned.' + lesson.id, sha256: sha(lesson.content),
    episodeRun: episode.runId, messageId: episode.payload.messageId }
  save('lesson', pin)
  const path = '/api/agents/' + agentId + '/memories/' + pin.revisionId
  const review = { ...org, scope: { ...org.scope, channelId: dest.id } }
  const task = { ...fixture.heldOut[0], prompt: 'Read the pinned procedure for this review.' }
  const script = { steps: [{ tool: 'memory_read', arguments: { id: lesson.id } }], reply: 'Review complete.' }
  const readFixture = { ...fixture, readers: { [task.id]: { naive: script, informed: script } } }
  for (const outcome of ['allow', 'deny']) {
    if (outcome === 'deny') {
      label = 'controller-restore'
      const shortProcedure = savedRows.find(row => row.audienceId === channelId && row.content.includes('printed number'))
      let withdrew = false
      await assert.rejects(forgetWithResumeProbe(ctx, review, shortProcedure.id, async () => {
        const rows = await store.run.findMany({ where: { agentId, status: 'running' },
          select: { id: true, contextViewRevision: true, contextView: true } })
        assert.equal(rows.length, 1)
        save('compacted-before-withdrawal', rows)
        assert.equal((await db.channelMember.deleteMany({ where: { userId, channelId } })).count, 1)
        withdrew = true
      }), { message: 'A retained context source was revoked or cannot be traced' })
      assert.ok(withdrew)
      save('restored-after-withdrawal', { memoryId: shortProcedure.id, sourceDigest: sha(shortProcedure.content),
        restored: false, decision: 'A retained context source was revoked or cannot be traced' })
    }
    label = outcome
    const api = await app.inject({ url: path, headers: { authorization: 'Bearer ' + token } })
    const result = api.json()
    const run = await runHeldOut(ctx, { org: review, fixture: readFixture, arm: { ...arm, consolidate: false },
      task, markers: [] })
    const calls = await store.toolCall.findMany({ where: { runId: run.runId },
      orderBy: { startedAt: 'asc' }, select: { toolName: true, success: true, outputPreview: true } })
    const toolMessages = run.requests.flat().filter(m => m.role === 'tool').map(m => m.content ?? '')
    const bodies = toolMessages.flatMap(text => {
      try {
        const data = JSON.parse(text.replace(/^\[Retained evidence: [a-f0-9-]+\]\n/, ''))
        return data.id === lesson.id && typeof data.content === 'string' ? [sha(data.content)] : []
      } catch { return [] }
    })
    const stored = await store.thought.findUniqueOrThrow({ where: { id: lesson.id }, select: { content: true } })
    save(outcome, { actor: userId, agentId, runId: run.runId, status: run.status, api: { status: api.statusCode,
      digest: result.data?.markdown ? sha(result.data.markdown) : null, code: result.error?.code },
      scopeMember: await store.channelMember.count({ where: { userId, channelId } }),
      storeDigest: sha(stored.content), calls, toolMessages, bodyDigests: bodies,
      recalls: await store.thoughtRecall.findMany({ where: { thoughtId: lesson.id, runId: run.runId },
        select: { id: true, appliedAt: true } }) })
  }
  await exerciseTicketQuote({ ctx, store, fixture, arm, review, save, setLabel: next => { label = next },
    request: ticketRequest })
  await collect()
  verifyCaptures(dir, pin, owner)
  console.log('P6 matched pinned lesson read on both fixture surfaces.')
}
try {
  await exercise()
} finally {
  await app.close()
  await harness.stop()
  await transport.close()
  await store.$disconnect()
  observers.close()
}
