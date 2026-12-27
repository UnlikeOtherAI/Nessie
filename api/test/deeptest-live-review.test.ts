import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import websocket from '@fastify/websocket'
import Fastify from 'fastify'
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws'
import type { DeepTestFindingRow, DeepTestInvestigation, DeepTestJob, DeepTestJobTrack } from '@nessie/runtime'

import { registerDeepTestWsRoute } from '../src/routes/integrations/deeptest-ws.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { DeepTestServiceDeps, ResolvedDeepTestContext } from '../src/services/deeptest-access.js'
import {
  isStandingFinding, mapCoverage, mapFindingDetail, mapFindingSummary, mapJobToReview, mapJobTrackToPart,
  mapReviewState, reviewedBranch, shortCommit,
} from '../src/services/deeptest-mapper.js'
import { WEBSOCKET_QUERY_TOKEN_ROUTES } from '../src/services/request-admission.js'
import { adoptMatchingInvestigations } from '../src/services/deeptest-review-sync.js'

const ORG_ID = '00000000-0000-4000-8000-000000000001'
const TEAM_ID = '00000000-0000-4000-8000-000000000002'
const ALICE_ID = '00000000-0000-4000-8000-000000000011'
const PROJECT_ID = '00000000-0000-4000-8000-000000000021'
const REPOSITORY = 'https://git.northwind.test/platform/payments.git'

const track = (status: string, over: Partial<DeepTestJobTrack> = {}) => ({
  track: 'security', investigation_id: 'inv-sec', pack: { name: 'software-security-fast', version: '1', title: 'Security' },
  status, status_reason: null, started_at: null, finished_at: null, completion: 0.5,
  obligations: { total: 10, done: 5, by_status: {} }, findings: { total: 1, by_severity: {}, by_status: {} },
  work_items: { total: 0, by_status: {} }, workers: { active: 0, gone: 0 }, reports: [], ...over,
}) as unknown as DeepTestJobTrack

const job = (status: string, tracks: DeepTestJobTrack[]) => ({
  id: 'job-1', status, selected_tracks: tracks.map((item) => item.track), source: { ref: 'main', revision: 'deadbeef12345678' },
  tracks, findings_total: 1, findings_by_severity: {}, created_at: '2026-12-26T10:00:00.000Z', started_at: null, finished_at: null,
}) as unknown as DeepTestJob

const fallback = { id: 'job-1', branch: 'main', commit: null, startedAt: '2026-12-26T10:00:00.000Z', finishedAt: null, state: 'running' }

test('a paused review says so and is never mistaken for one that needs somebody', () => {
  const paused = mapJobToReview(job('paused', [track('paused')]), fallback)
  assert.deepEqual([paused.state, paused.paused, paused.stuck], ['stopped', true, undefined])
  assert.deepEqual([paused.parts[0]?.state, paused.parts[0]?.paused], ['stopped', true])

  const cancelled = mapJobTrackToPart(track('cancelled'))
  assert.equal(cancelled.state, 'stopped')
  assert.equal('paused' in cancelled, false)
  assert.equal(mapReviewState('blocked'), 'stuck')
})

const findingRow = (over: Partial<DeepTestFindingRow> = {}): DeepTestFindingRow => ({
  id: 'find-1', investigation_id: 'inv-sec', title: 'Mutation without ownership check', statement: 'Any caller can remove an order.',
  severity: 'high', classification: 'supported', status: 'validated', created_at: '2026-12-26T10:00:00.000+00:00', ...over,
})

const UNDECIDED = { standing: { decision: 'new', ignored: null, ticket: null } } as const

test('a finding says when to fix it, how sure DeepTest is and what the second reviewer said', () => {
  const plain = mapFindingDetail(findingRow(), UNDECIDED)
  assert.equal(plain.fixBy, '2027-01-02T10:00:00.000Z', 'a High finding is due in 7 days')
  assert.equal(mapFindingDetail(findingRow({ severity: 'critical' }), UNDECIDED).fixBy, '2026-12-28T10:00:00.000Z')
  assert.deepEqual([plain.confidence, plain.impact, plain.fix, plain.secondOpinion], ['confirmed', [], [], { state: 'none' }])

  assert.equal(mapFindingDetail(findingRow({ status: 'proposed' }), UNDECIDED).confidence, 'likely', 'a second reviewer has yet to rule')
  assert.equal(mapFindingDetail(findingRow({ classification: 'potential' }), UNDECIDED).confidence, 'likely')
  assert.equal(mapFindingDetail(findingRow({ classification: 'insufficient_evidence' }), UNDECIDED).confidence, 'unchecked')

  const upheld = mapFindingDetail(findingRow({ review: { verdict: 'uphold', rationale: 'No check on the route.' } }), UNDECIDED)
  assert.deepEqual(upheld.secondOpinion, { state: 'agreed', text: 'No check on the route.' })
  const review = { verdict: 'downgrade', rationale: 'Only staff reach it.' } as const
  const lowered = mapFindingDetail(findingRow({ review, severity: 'medium', revisions: [
    { version: 1, reason: 'proposed', snapshot: { severity: 'high' } },
    { version: 2, reason: 'review:downgrade', snapshot: { severity: 'medium' } },
  ] }), UNDECIDED)
  assert.deepEqual(lowered.secondOpinion, { state: 'lowered', from: 'high', text: 'Only staff reach it.' })
})

test('a finding is in the same folder in the list, which has no evidence, and on its own page', () => {
  const area = (over: Partial<DeepTestFindingRow>) => mapFindingSummary(findingRow(over), UNDECIDED).area
  const evidence = [{ locator: { path: 'worker/src/jobs/send.ts', start_line: 3 } }]
  const workflow = [{ kind: 'architecture-workflow', key: 'api/src/routes/orders/create.ts:169' }]
  assert.deepEqual([area({ subjects: workflow }), area({ evidence, subjects: workflow })], ['api/src/routes', 'api/src/routes'])
  assert.equal(area({ subjects: [{ kind: 'file', key: 'src/admin.ts' }] }), 'src')
  assert.equal(area({ evidence, subjects: [{ kind: 'architecture-workflow', key: 'startup' }] }), 'worker/src/jobs')
  assert.equal(area({ subjects: [{ kind: 'architecture-workflow', key: 'startup' }] }), null)
})

test('a finding is named by one place, and its text is said once', () => {
  const about = [{ kind: 'file', key: 'src/admin.ts' }]
  const evidence = [{ locator: { path: 'src/db.ts', start_line: 3 } }, { locator: { path: 'src/admin.ts', start_line: 40 } }]
  assert.equal(mapFindingSummary(findingRow({ subjects: about }), UNDECIDED).where, 'src/admin.ts')
  assert.equal(mapFindingSummary(findingRow({ evidence, subjects: about }), UNDECIDED).where, 'src/admin.ts:40')
  const nowhere = findingRow({ subjects: [{ kind: 'architecture-workflow', key: 'startup' }] })
  assert.equal(mapFindingSummary(nowhere, UNDECIDED).where, '')
  const statement = 'A job drops `lateReply`.\n\nIt never retries.'
  const read = mapFindingDetail(findingRow({ title: 'A job drops `lateReply`', statement }), UNDECIDED)
  assert.deepEqual([read.title, read.statement], ['A job drops lateReply', 'A job drops lateReply'])
  assert.deepEqual(read.found, ['A job drops `lateReply`.', 'It never retries.'])
  assert.deepEqual(mapFindingDetail(findingRow({ title: 'Same.', statement: 'Same.' }), UNDECIDED).found, [])
})

test('a review started at a commit names the project’s branch, and its commit once', () => {
  const revision = 'deadbeef12345678deadbeef12345678deadbeef'
  assert.equal(reviewedBranch({ ref: revision, revision }, 'main'), 'main')
  assert.equal(reviewedBranch({ ref: 'release/2', revision }, 'main'), 'release/2')
  assert.deepEqual([shortCommit(revision), shortCommit(null)], ['deadbeef1234', 'HEAD'])
})

test('only a review that reads file by file counts files', () => {
  const artifacts = { accounted: 1, context: 2, discovered: 9, excluded: 6 }
  const read = { artifacts } as Parameters<typeof mapCoverage>[0]
  assert.deepEqual(mapCoverage(read, [])?.files, { checked: 1, context: 2, leftOut: 6, total: 9 })
  assert.equal(mapCoverage(read, [], false)?.files, null)
})

test('a finding the second reviewer turned down is no longer one', () => {
  assert.deepEqual(['proposed', 'validated', 'rejected', 'superseded', 'withdrawn'].filter((status) => isStandingFinding({ status })),
    ['proposed', 'validated'])
})

const investigation = (
  id: string, minutesOld: number, over: Partial<DeepTestInvestigation> = {},
): DeepTestInvestigation => ({
  id, status: 'running', created_at: new Date(Date.now() - minutesOld * 60_000).toISOString(),
  source: { kind: 'git', display_name: 'platform/payments', ref: 'main', revision: null }, ...over,
}) as unknown as DeepTestInvestigation

test('only a settled review nobody owns is taken into a project', async () => {
  const taken: string[] = []
  const deps = {
    deepTestIdentity: null,
    deepTestClient: {
      listInvestigations: async () => [
        investigation('being-started', 0),
        investigation('other-project', 60),
        investigation('other-project-track', 60),
        investigation('own-track', 60),
        investigation('from-elsewhere', 60, { pack: { name: 'system-architecture' } }),
        investigation('its-security', 60, { pack: { name: 'software-security-fast' } }),
      ],
    },
    prisma: {
      deepTestReview: {
        findMany: async ({ where }: { where: { organizationId?: string } }) => {
          assert.equal(where.organizationId, ORG_ID)
          return [{ investigationId: 'other-project', trackInvestigations: { architecture: 'other-project-track' } }]
        },
        create: async ({ data }: { data: { investigationId: string; startedAt: Date; tracks: string[] } }) => {
          taken.push(`${data.investigationId}: ${data.tracks.join()}`)
          return { id: data.investigationId, ...data }
        },
      },
    },
  } as unknown as DeepTestServiceDeps
  const project = {
    id: PROJECT_ID,
    deepTestRepository: { repositoryUrl: REPOSITORY, repositoryLabel: REPOSITORY, branch: 'main' },
    deepTestReviews: [{
      id: 'review-1', investigationId: 'own', trackInvestigations: { security: 'own', architecture: 'own-track' },
      branch: 'main', commit: null, startedAt: new Date(), finishedAt: null, state: 'running',
    }],
  }
  const context = { organizationId: ORG_ID, userId: ALICE_ID } as ResolvedDeepTestContext
  await adoptMatchingInvestigations(deps, context, [project])
  assert.deepEqual(taken, ['from-elsewhere: architecture', 'its-security: security'])
})

const actorContext = {
  actor: { actorType: 'user', actorId: ALICE_ID, role: 'owner' },
  tenant: { organizationId: ORG_ID, teamId: TEAM_ID },
  actionContext: { teamId: TEAM_ID, uoaIdentity: { subject: 'uoa-alice', tokenVersion: 1, organizationId: 'uoa-org-1', teamId: 'uoa-team-1' } },
}

/** Nessie's relay in front of a DeepTest stand-in that this test speaks for. */
const relay = async (t: { after: (done: () => unknown) => void }) => {
  const upstream = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(upstream, 'listening')
  const connections: Array<{ socket: ServerSocket; url: string }> = []
  upstream.on('connection', (socket, request) => connections.push({ socket, url: String(request.url) }))

  const project = {
    id: PROJECT_ID, name: 'Payments API', isSecurityProject: true, deepTestFindingTickets: [],
    members: [{ userId: ALICE_ID }], deepTestRepository: { projectId: PROJECT_ID },
    deepTestReviews: [{
      id: 'review-1', investigationId: 'inv-sec', jobId: 'job-1', tracks: ['security'], branch: 'main', commit: null,
      startedAt: new Date(), finishedAt: null, state: 'running',
    }],
  }
  const deps = {
    authenticateRequest: async () => ({ actorContext }),
    encryptionKeyRing: {}, personDisplays: {}, deepTestIdentity: null,
    uoaDeepTestCompliance: {
      getOrgContract: async () => ({ viewer_kyc: { state: 'verified' }, agreement: { state: 'signed' } }),
    },
    deepTestClient: {
      wsUpgradeConfig: async (_ctx: unknown, path: string) => ({
        url: `ws://127.0.0.1:${(upstream.address() as AddressInfo).port}${path}`, headers: {},
      }),
    },
    prisma: {
      organization: { findUnique: async () => ({ id: ORG_ID, name: 'Northwind', externalOrgId: 'uoa-org-1' }) },
      team: { findUnique: async () => ({ id: TEAM_ID, externalTeamId: 'uoa-team-1' }) },
      user: { findUnique: async () => ({ id: ALICE_ID, displayName: 'Alice', email: null, uoaSub: 'uoa-alice' }) },
      project: { findFirst: async () => project },
    },
  } as unknown as RouteDeps

  const app = Fastify()
  await app.register(websocket)
  app.addHook('onRequest', async (request) => { Object.assign(request, { actorContext }) })
  await app.register(async (scope) => registerDeepTestWsRoute(scope, deps))
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  t.after(async () => {
    for (const { socket } of connections) socket.terminate()
    await app.close()
    upstream.close()
  })

  const open = async (query = '') => {
    const connected = once(upstream, 'connection')
    const page = new WebSocket(`${origin.replace('http:', 'ws:')}/api/v1/integrations/deeptest/projects/${PROJECT_ID}/ws${query}`)
    const frames: Array<Record<string, unknown>> = []
    let heard: () => void = () => undefined
    page.addEventListener('message', (event) => {
      frames.push(JSON.parse(String(event.data)) as Record<string, unknown>)
      heard()
    })
    await connected
    const { socket, url } = connections[connections.length - 1]!
    return {
      url,
      /** What reaches the page of `messages`: a pong behind them marks the end. */
      through: async (messages: unknown[]) => {
        frames.length = 0
        for (const message of [...messages, { op: 'pong' }]) socket.send(JSON.stringify(message))
        while (frames.at(-1)?.type !== 'pong') await new Promise<void>((done) => { heard = done })
        return frames.slice(0, -1)
      },
    }
  }
  return { open }
}

const finding = (seq: number, at: Date) => ({
  op: 'finding',
  finding: {
    event_seq: seq, event_type: 'finding.proposed', at: at.toISOString(), job_id: 'job-1', track: 'security', investigation_id: 'inv-sec',
    finding_id: `find-${seq}`, title: 'Missing check', severity: 'high', status: 'proposed', subjects: [{ kind: 'file', key: 'src/a.ts' }],
  },
})
const report = (at: Date) => ({ op: 'report', job_id: 'job-1', track: 'security', investigation_id: 'inv-sec', report_id: 'rep-1', status: 'ready', at: at.toISOString() })

test('opening a review announces what happens from then on, not its history', { timeout: 15_000 }, async (t) => {
  const { open } = await relay(t)
  const hourAgo = new Date(Date.now() - 3_600_000)

  const first = await open()
  assert.match(first.url, /^\/v1\/jobs\/job-1\/ws\?state=true&after=0$/)
  const seen = await first.through([finding(1, hourAgo), report(hourAgo), finding(2, new Date()), report(new Date())])
  assert.deepEqual(seen.map((frame) => frame.type), ['finding', 'report'])
  assert.equal((seen[0]!.finding as { findingId: string }).findingId, 'find-2')

  // Somebody who lost the connection asks for what they missed, however long ago it was.
  const back = await open('?after=1')
  assert.match(back.url, /after=1$/)
  assert.deepEqual((await back.through([finding(2, hourAgo)])).map((frame) => frame.type), ['finding'])
})

test('the engine\'s own event data stays on the server', { timeout: 15_000 }, async (t) => {
  const { open } = await relay(t)
  const page = await open()
  const seen = await page.through([
    { op: 'track.event', job_id: 'job-1', track: 'security', event: { seq: 7, type: 'work_item.failed', data: { message: 'token ghs_secret' } } },
  ])
  assert.deepEqual(seen, [{ type: 'track.event', jobId: 'job-1', track: 'security', event: { seq: 7, type: 'work_item.failed' } }])
})

test('a browser may sign in to the stream the way it can, in its address', () => {
  assert.ok(WEBSOCKET_QUERY_TOKEN_ROUTES.has('/api/v1/integrations/deeptest/projects/:projectId/ws'))
})
