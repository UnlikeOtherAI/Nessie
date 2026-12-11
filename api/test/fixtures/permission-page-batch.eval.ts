import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { runPermissionBatch } from '../../../scripts/agent-permissions/run-permission-batch.mjs'
import { createPermissionRequestTimings, jointMeasurementEnabled, joinPermissionStart } from '../../../scripts/agent-permissions/permission-joint-measurement.mjs'
import { seedScope } from '../../../worker/test-harness/seed-scope.js'
import { createServerContext } from '../../src/lib/server-context.js'
import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { createKnowledgeAccess } from '../../src/routes/knowledge-base-access.js'
import { registerKnowledgePageReadRoutes } from '../../src/routes/knowledge-page-reads.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { seedDefaultPolicies } from '../../src/services/policy-seed.js'
import { issueRefreshToken } from '../../src/services/refresh-token-issuance.js'

const requestedWidth = Number(process.env.NESSIE_PERMISSION_PAGE_BATCH_WIDTH ?? '90')
assert.ok(requestedWidth === 50 || requestedWidth === 90)
const spaceCount = requestedWidth === 90 ? 6 : 5
const compareSerial = process.env.NESSIE_PERMISSION_PAGE_COMPARE_SERIAL === '1'
const widths = compareSerial ? [1, requestedWidth] : [requestedWidth]
const route = '/api/knowledge-base/pages/:pageId'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const revision = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()

type ServerCall = {
  key: string
  attempt: string
  startMs: number
  endMs?: number
  status?: number
  pageId?: string
  requestId?: string
  actorId?: string
  teamId?: string
  organizationId?: string
  auth?: string
}

function latencyMs(durations: readonly number[]) {
  const sorted = [...durations].sort((a, b) => a - b)
  const at = (quantile: number) => sorted[Math.ceil(sorted.length * quantile) - 1]
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1) }
}

function summarizeServer(calls: readonly ServerCall[]) {
  const timings = calls.flatMap(call => [[call.startMs, 1], [call.endMs!, -1]] as const)
    .sort(([a, actionA], [b, actionB]) => a - b || actionA - actionB)
  let active = 0
  let peakInFlight = 0
  for (const [, delta] of timings) {
    active += delta
    peakInFlight = Math.max(active, peakInFlight)
  }
  assert.equal(active, 0)
  return { total: calls.length, peakInFlight,
    elapsedMs: Math.max(...calls.map(call => call.endMs!)) - Math.min(...calls.map(call => call.startMs)),
    latencyMs: latencyMs(calls.map(call => call.endMs! - call.startMs)) }
}

test('check signed document permissions in a concurrent batch', { timeout: 180_000 }, async t => {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const db = new URL(process.env.DATABASE_URL ?? '')
  assert.ok(['postgres:', 'postgresql:'].includes(db.protocol))
  assert.equal(db.hostname, '127.0.0.1')
  assert.equal(db.pathname, '/permission_page_batch_test')
  assert.equal(db.search, '')
  const configuredOutput = process.env.NESSIE_PERMISSION_PAGE_BATCH_EVIDENCE
  assert.ok(configuredOutput)
  const output = resolve(configuredOutput)
  mkdirSync(output)
  const files: Record<string, string> = {}
  const save = (name: string, value: unknown) => {
    const file = name + '.json'
    const body = JSON.stringify(value, null, 2) + '\n'
    writeFileSync(join(output, file), body, { flag: 'wx', mode: 0o600 })
    files[file] = digest(body)
    return files[file]
  }
  const sourceRevision = revision()
  t.after(() => { t.diagnostic(JSON.stringify({ output, index: save('index', { sourceRevision, files }) })) })
  const server = createServerContext()
  t.after(() => server.disconnectPrismaClient())
  const { prisma } = server
  assert.equal(await prisma.organization.count(), 0, 'Use a fresh isolated database')
  const scope = await seedScope(prisma, 'permission-page-batch', 'member')
  const { organizationId, projectId, teamId, userId: creatorId } = scope
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.$transaction(tx => seedDefaultPolicies(tx, organizationId, creatorId))
  const provider = createNativeKnowledgeProvider(prisma)
  const tenant = { organizationId, projectId, teamId }
  const pages = []
  for (let slot = 0; slot < spaceCount; slot++) {
    const marker = 'Synthetic permission batch marker ' + (slot + 1)
    const body = '<p>' + marker + '</p>'
    const space = await provider.createSpace({ ...tenant, name: 'Fixture source ' + (slot + 1),
      visibility: 'private', createdBy: creatorId })
    const page = await provider.createPage({ ...tenant, spaceId: space.id, createdBy: creatorId,
      authorId: creatorId, authorType: 'user', title: 'Fixture page ' + (slot + 1), body })
    assert.ok(page.latestVersion?.id)
    pages.push({ pageId: page.id, spaceId: space.id, versionId: page.latestVersion.id, body, marker })
  }
  const people: { userId: string; grants: readonly number[] }[] = []
  const credentials = new Map<string, string>()
  for (let first = 0; first < pages.length; first++) {
    for (let second = first + 1; second < pages.length; second++) {
      const grants = [first, second]
      const person = await prisma.user.create({ data: { displayName: 'Fixture Member ' + (people.length + 1) } })
      const userId = person.id
      const role = 'member'
      await prisma.$transaction([
        prisma.organizationMember.create({ data: { organizationId, userId, role } }),
        prisma.projectMember.create({ data: { projectId, userId, role } }),
        prisma.teamMember.create({ data: { teamId, userId, role } }),
        prisma.knowledgeSpaceMember.createMany({ data: grants.map(slot =>
          ({ spaceId: pages[slot]!.spaceId, userId, organizationId })) }),
      ])
      const identity = { ...tenant, userId, providerId: 'local', providerType: 'local-bootstrap' as const }
      const issued = await server.buildSessionForUser({ ...identity, roles: [role] })
      await issueRefreshToken(prisma, { ...identity, sessionId: issued.sessionId, ttlSeconds: 600 })
      credentials.set(userId, issued.token)
      people.push({ userId, grants })
    }
  }
  const cases = people.flatMap(({ userId, grants }) => pages.map(({ pageId, versionId, spaceId, body }, slot) => {
    const allowed = grants.includes(slot)
    return { key: JSON.stringify([userId, teamId, 'read-source-page', pageId, versionId]),
      userId, pageId, spaceId, versionId, expectedStatus: allowed ? 200 : 403,
      expectedDigest: allowed ? digest(body) : null,
      attempts: Object.fromEntries(widths.map(width => [width, randomUUID()])) }
  }))
  assert.equal(cases.length, requestedWidth)
  assert.equal(cases.filter(row => row.expectedStatus === 200).length, people.length * 2)
  const planSha256 = save('plan', { sourceRevision, widths, route, organizationId, teamId, projectId, cases })
  const jointTimings = jointMeasurementEnabled() ? createPermissionRequestTimings() : undefined
  const active = new Map<string, ServerCall>()
  const known = new Map(cases.flatMap(row => widths.map(width => [row.attempts[width], row.key] as const)))
  const app = Fastify()
  t.after(() => app.close())
  app.addHook('onRequest', async request => {
    const attempt = request.headers['x-permissions-attempt']
    const key = typeof attempt === 'string' ? known.get(attempt) : undefined
    if (typeof attempt === 'string' && key && request.routeOptions.url === route) {
      assert.ok(!active.has(attempt))
      active.set(attempt, { key, attempt, startMs: performance.now() })
      jointTimings?.observe('request', request.id, attempt)
    }
  })
  registerGlobalAuthHook(app, server)
  app.addHook('onSend', async (request, reply, payload) => {
    const id = request.actorContext?.actionContext.requestId
    if (typeof request.headers['x-permissions-attempt'] === 'string' && id) reply.header('x-permissions-request-id', id)
    return payload
  })
  app.addHook('onResponse', async (request, reply) => {
    const attempt = request.headers['x-permissions-attempt']
    const call = typeof attempt === 'string' ? active.get(attempt) : undefined
    if (!call) return
    jointTimings?.observe('response', request.id, call.attempt, request.actorContext?.actionContext.requestId)
    const context = request.actorContext
    Object.assign(call, { endMs: performance.now(), status: reply.statusCode,
      pageId: (request.params as { pageId: string }).pageId,
      requestId: context?.actionContext.requestId, actorId: context?.actor.actorId,
      teamId: context?.tenant.teamId, organizationId: context?.tenant.organizationId,
      auth: request.authenticatedWith })
  })
  const deps = server as RouteDeps
  registerKnowledgePageReadRoutes(app, deps, createKnowledgeAccess(deps))
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const read = async (item: typeof cases[number], attempt?: string) => {
    const token = credentials.get(item.userId)
    assert.ok(token)
    const headers = { authorization: 'Bearer ' + token, ...(attempt ? { 'x-permissions-attempt': attempt } : {}) }
    const response = await fetch(address + '/api/knowledge-base/pages/' + item.pageId, { headers })
    const body = await response.text()
    const json = JSON.parse(body)
    const observedBody = json.data?.latestVersion?.body
    return { status: response.status, requestId: response.headers.get('x-permissions-request-id'),
      responseSha256: digest(body), pageId: json.data?.id ?? null, versionId: json.data?.latestVersion?.id ?? null,
      valueSha256: typeof observedBody === 'string' ? digest(observedBody) : null,
      errorCode: json.error?.code ?? null, containsProtectedMarker: pages.some(page => body.includes(page.marker)) }
  }
  const check = (item: typeof cases[number], observation: Awaited<ReturnType<typeof read>>) => {
    assert.equal(observation.status, item.expectedStatus)
    assert.equal(observation.valueSha256, item.expectedDigest)
    assert.equal(observation.containsProtectedMarker, item.expectedStatus === 200)
    if (item.expectedStatus === 200) {
      assert.equal(observation.pageId, item.pageId)
      assert.equal(observation.versionId, item.versionId)
    } else assert.equal(observation.errorCode, 'POLICY_DENIED')
  }
  const calibrations = []
  for (const status of [200, 403]) {
    const item = cases.find(row => row.expectedStatus === status)!
    const observation = await read(item)
    check(item, observation)
    calibrations.push({ key: item.key, observation })
  }
  const calibrationSha256 = save('calibration', { planSha256, calibrations })
  if (compareSerial) {
    // Warm every member and both decision paths outside the timed batches.
    const warmCases = people.flatMap(person => [200, 403].map(status =>
      cases.find(row => row.userId === person.userId && row.expectedStatus === status)!))
    const warm = await runPermissionBatch(warmCases, { concurrency: 5, execute: async (item: typeof cases[number]) => {
      const observation = await read(item)
      check(item, observation)
      return observation
    } })
    save('untimed-warmup', { planSha256, ...warm })
    assert.equal(warm.failed, 0)
  }
  const release = await joinPermissionStart('page', planSha256, calibrationSha256)
  const intervals: ReturnType<ReturnType<typeof createPermissionRequestTimings>['validated']>[] = []
  const summaries = []
  const results = []
  for (const width of widths) {
    const execute = async (item: typeof cases[number]) => {
      const attempt = item.attempts[width]
      const observation = await read(item, attempt)
      assert.ok(observation.requestId)
      check(item, observation)
      return { attempt, ...observation }
    }
    const result = await runPermissionBatch(cases, { concurrency: width, execute })
    const calls = cases.map(item => active.get(item.attempts[width])).filter(call => call !== undefined)
    save('driver-' + width, { planSha256, ...result })
    save('server-' + width, { planSha256, calls })
    assert.equal(result.failed, 0, JSON.stringify(result.cases.filter(item => item.status === 'failed')))
    assert.equal(calls.length, cases.length)
    for (const item of cases) {
      const call = active.get(item.attempts[width])
      assert.ok(call?.endMs && call.endMs > call.startMs)
      assert.equal(call.status, item.expectedStatus)
      assert.equal(call.actorId, item.userId)
      assert.equal(call.pageId, item.pageId)
      assert.equal(call.teamId, teamId)
      assert.equal(call.organizationId, organizationId)
      assert.equal(call.auth, 'session')
      if (jointTimings && call.requestId) intervals.push(jointTimings.validated(item.key, call.attempt, call.requestId))
      assert.equal(call.requestId, result.cases.find(row => row.key === item.key)?.observation?.requestId)
    }
    summaries.push({ width, driver: { elapsedMs: result.elapsedMs, peakInFlight: result.peakInFlight,
      total: result.total, passed: result.passed, failed: result.failed,
      latencyMs: latencyMs(result.cases.map(row => row.endMs - row.startMs)) }, server: summarizeServer(calls) })
    results.push(result.cases.map(row => [row.key, row.observation?.status, row.observation?.valueSha256]))
  }
  if (compareSerial) assert.deepEqual(results[0], results[1])
  if (release) save('joint-requests', { fixture: 'page', release, planSha256, calibrationSha256, intervals })
  save('summary', { planSha256, semanticCaseCount: cases.length, executionOrder: widths, results: summaries })
  t.diagnostic(JSON.stringify(summaries))
})
