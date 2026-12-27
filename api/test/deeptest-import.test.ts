import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { DeepTestClient, DeepTestFindingRow } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { seedBoardTaskTypes } from '@nessie/team-admin'

import type { DeepTestServiceDeps } from '../src/services/deeptest-access.js'
import { ensureFindingTicket, getFindingDetail } from '../src/services/deeptest-findings.js'
import { ignoreFindings, importFindings } from '../src/services/deeptest-import.js'
import { getReviewProjectDetail } from '../src/services/deeptest-review-detail.js'
import { setReviewRepository, startProjectReview } from '../src/services/deeptest-start.js'

// An ordinary project has its architecture reviewed, and the findings become tickets in epics, against a
// real database: what is chosen, what is put aside, and what a second import or a second review does.
const databaseTest = process.env.DATABASE_URL ? test : test.skip

const finding = (id: string, over: Partial<DeepTestFindingRow> = {}): DeepTestFindingRow => ({
  id, investigation_id: 'inv-arch', job_id: 'job-1', track: 'architecture', title: `Problem ${id}`,
  statement: `The module does ${id}.`, impact: 'A change breaks two features.', severity: 'medium', status: 'validated',
  requirement_key: 'arch.layers', created_at: '2026-12-26T10:00:00.000Z', provenance: { lineage: `line-${id}` },
  evidence: [{ locator: { path: 'src/orders/api/route.ts', start_line: 12, end_line: 20 }, verification: 'verified' }],
  ...over,
}) as DeepTestFindingRow

const world = async (prisma: PrismaClient) => {
  const org = await prisma.organization.create({ data: { name: `deeptest ${randomUUID()}`, externalOrgId: randomUUID() } })
  const root = await prisma.project.create({ data: { name: 'Root', organizationId: org.id, channelRoot: true } })
  const team = await prisma.team.create({ data: { name: 'Team', projectId: root.id, externalTeamId: randomUUID() } })
  const user = await prisma.user.create({
    data: { displayName: 'Owner', email: `deeptest-${randomUUID()}@example.test`, uoaSub: randomUUID() },
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, role: 'owner', userId: user.id } })
  const project = await prisma.project.create({ data: { name: 'Orders', organizationId: org.id, teamId: team.id } })
  const board = await prisma.board.create({
    data: { name: 'Delivery', organizationId: org.id, position: 0, projectId: project.id, isDefault: true },
    select: { id: true, projectId: true, organizationId: true },
  })
  await prisma.boardColumn.create({
    data: { boardId: board.id, organizationId: org.id, name: 'To do', category: 'todo', position: 0 },
  })
  await prisma.$transaction((tx) => seedBoardTaskTypes(tx, board))

  const state = {
    access: { read: true, change: true },
    announced: [] as string[],
    findings: [
      finding('a', { severity: 'critical', evidence: [] }),
      finding('b', { severity: 'high' }),
      finding('c', { severity: 'high', requirement_key: 'arch.cycles' }),
      finding('d', { severity: 'low' }),
      finding('gone', { severity: 'high', status: 'rejected' }),
    ],
    job: 0,
    jobBody: null as Record<string, unknown> | null,
    tokens: [] as string[],
  }
  const job = (id: string) => ({
    id, name: 'Orders', status: 'completed', status_reason: null, selected_tracks: ['architecture'],
    source: { kind: 'git', display_name: 'orders', ref: 'main', revision: 'deadbeef1234' },
    tracks: [{
      track: 'architecture', investigation_id: id === 'job-1' ? 'inv-arch' : `inv-${id}`, status: 'completed', status_reason: null,
      pack: { name: 'software-architecture', version: '1', title: 'Architecture' }, started_at: null, finished_at: null,
      completion: 1, obligations: { total: 4, done: 4, by_status: {} }, findings: { total: 4, by_severity: {}, by_status: {} },
      work_items: { total: 0, by_status: {} }, workers: { active: 0, gone: 0 }, reports: [],
    }],
    findings_total: 4, findings_by_severity: {}, reports_ready: 0,
    created_at: '2026-12-26T10:00:00.000Z', started_at: null, finished_at: null,
  })
  const client = {
    storeSourceCredential: async (_call: unknown, token: string) => {
      state.tokens.push(token)
      return { credential_ref: 'sc_1' }
    },
    listInferenceOptions: async () => [
      { id: 'external', available: true, external: true, default: true },
      { id: 'nessie', available: false, external: false, default: false },
    ],
    createJob: async (_call: unknown, body: Record<string, unknown>) => {
      state.job += 1
      state.jobBody = body
      return job(`job-${state.job}`)
    },
    getJob: async (_call: unknown, id: string) => job(id),
    listJobFindings: async () => state.findings,
    listFindings: async () => state.findings,
    getFinding: async (_call: unknown, id: string) => state.findings.find((row) => row.id === id)!,
    getCoverage: async () => null,
    listRequirements: async () => [
      { id: 'r1', key: 'arch.layers', title: 'Layers point one way' }, { id: 'r2', key: 'arch.cycles', title: 'No cycles' },
    ],
    listJobReports: async () => [],
  } as unknown as DeepTestClient
  const deps: DeepTestServiceDeps = {
    prisma,
    encryptionKeyRing: { activeVersion: 'v1', keys: { v1: 'deeptest-import-encryption-root-material' } },
    personDisplays: {
      resolve: async (_db: unknown, input: { userIds: string[] }) =>
        input.userIds.map((userId) => ({ userId, displayName: 'Owner' })),
    } as unknown as DeepTestServiceDeps['personDisplays'],
    uoaCompliance: null,
    deepTestIdentity: null,
    deepTestClient: client,
    projectAccess: async () => state.access,
    announceTicket: async (taskId) => { state.announced.push(taskId) },
  }
  const actor = {
    actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id },
    actionContext: {
      requestId: randomUUID(), teamId: team.id,
      uoaIdentity: { subject: user.uoaSub, tokenVersion: 1, organizationId: org.externalOrgId, teamId: team.externalTeamId },
    },
  } as unknown as AuthorizedActionContext
  const tasks = () => prisma.task.findMany({
    where: { projectId: project.id }, orderBy: { number: 'asc' }, include: { parentTask: { select: { title: true } } },
  })
  return {
    actor, board, deps, project, state, tasks, user,
    start: () => startProjectReview(deps, actor, 'req', project.id, {
      repository: { host: 'github', repository: 'northwind/orders', branch: 'main', token: 'pat_1' },
    }),
    detail: () => getReviewProjectDetail(deps, actor, 'req', project.id),
    clean: async () => {
      await prisma.organization.delete({ where: { id: org.id } })
      await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined)
    },
  }
}

type World = Awaited<ReturnType<typeof world>>

const inWorld = (name: string, run: (w: World, prisma: PrismaClient) => Promise<void>) =>
  databaseTest(name, async () => {
    const prisma = new PrismaClient()
    const w = await world(prisma)
    try {
      await run(w, prisma)
    } finally {
      await w.clean()
      await prisma.$disconnect()
    }
  })

const hasCode = (code: string) => (error: { code?: string }) => error.code === code

inWorld('an ordinary project has only its architecture reviewed, by people who may change it', async (w) => {
  const before = await w.detail()
  assert.deepEqual([before.project.security, before.project.repository, before.reviewId], [false, null, null])
  await assert.rejects(startProjectReview(w.deps, w.actor, 'req', w.project.id), hasCode('REPOSITORY_REQUIRED'))
  await assert.rejects(
    startProjectReview(w.deps, w.actor, 'req', w.project.id, { tracks: ['security', 'architecture'] }),
    hasCode('SECURITY_PROJECT_REQUIRED'))
  await assert.rejects(
    startProjectReview(w.deps, w.actor, 'req', w.project.id, {
      inference: 'nessie', repository: { host: 'github', repository: 'northwind/orders', branch: 'main' },
    }),
    hasCode('DEEPTEST_INFERENCE_UNAVAILABLE'))
  assert.equal(w.state.jobBody, null)

  await w.start()
  assert.deepEqual([w.state.jobBody?.tracks, w.state.jobBody?.inference_option], [['architecture'], 'external'])
  const after = await w.detail()
  assert.equal(after.project.repository?.hasToken, true)
  assert.deepEqual(after.findings.map((row) => [row.id, row.decision, row.rule?.title, row.area]), [
    ['a', 'new', 'Layers point one way', null],
    ['b', 'new', 'Layers point one way', 'src/orders/api'],
    ['c', 'new', 'No cycles', 'src/orders/api'],
    ['d', 'new', 'Layers point one way', 'src/orders/api'],
  ])

  w.state.access = { read: true, change: false }
  assert.equal((await w.detail()).project.canEdit, false)
  await assert.rejects(w.start(), hasCode('PROJECT_CHANGE_REFUSED'))
  w.state.access = { read: false, change: false }
  await assert.rejects(w.detail(), hasCode('PROJECT_NOT_FOUND'))
})

inWorld('a stored access token is never sent to another repository', async (w) => {
  await w.start()
  assert.deepEqual(w.state.tokens, ['pat_1'])
  const change = (repository: string, token?: string | null) =>
    setReviewRepository(w.deps, w.actor, 'req', w.project.id, { host: 'github', repository, branch: 'main', token })
      .then((saved) => saved.repository.hasToken)
  assert.equal(await change('northwind/orders'), true)
  assert.equal(await change('elsewhere/orders'), false)
  assert.equal(await change('elsewhere/orders', 'pat_2'), true)
  assert.equal(await change('elsewhere/orders', null), false)
})

inWorld('an import makes one ticket for each finding, in an epic for each severity', async (w) => {
  await w.start()
  await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['d'], ignored: true })
  const made = await importFindings(w.deps, w.actor, 'req', w.project.id, { groupBy: 'severity' })
  assert.deepEqual([made.tickets.map((ticket) => ticket.findingId), made.remaining], [['a', 'b', 'c'], 0])
  assert.deepEqual(made.epics.map((epic) => epic.title), ['Architecture review: Critical', 'Architecture review: High'])
  assert.equal(w.state.announced.length, 1)

  const tasks = await w.tasks()
  assert.deepEqual(tasks.map((task) => [task.title, task.parentTask?.title ?? null, task.priority]), [
    ['Architecture review: Critical', null, 'medium'],
    ['Problem a', 'Architecture review: Critical', 'urgent'],
    ['Architecture review: High', null, 'medium'],
    ['Problem b', 'Architecture review: High', 'high'],
    ['Problem c', 'Architecture review: High', 'high'],
  ])
  const body = tasks.find((task) => task.title === 'Problem b')!.detail ?? ''
  assert.match(body, /The module does b\.[\s\S]*A change breaks two features\.[\s\S]*`src\/orders\/api\/route\.ts:12`/)
  assert.match(body, new RegExp(`/projects/${w.project.id}/architecture/findings/b`))

  const again = await importFindings(w.deps, w.actor, 'req', w.project.id, { groupBy: 'severity' })
  assert.deepEqual([again.tickets, again.epics, again.remaining], [[], [], 0])
  const detail = await w.detail()
  assert.deepEqual(detail.findings.map((row) => row.decision), ['ticket', 'ticket', 'ticket', 'ignored'])
  assert.equal(detail.findings[3]?.ignored?.by, 'Owner')
  assert.deepEqual(detail.project.open, { critical: 1, high: 2, medium: 0, low: 0 })
  assert.match(detail.findings[0]?.ticket?.key ?? '', /-\d+$/)
})

inWorld('two imports at once make nothing twice', async (w) => {
  await w.start()
  const both = await Promise.all([1, 2].map(() =>
    importFindings(w.deps, w.actor, 'req', w.project.id, { groupBy: 'rule' })))
  assert.equal(both.flatMap((made) => made.tickets).length, 4)
  const tasks = await w.tasks()
  assert.deepEqual(tasks.map((task) => task.title).sort(), [
    'Architecture review: Layers point one way', 'Architecture review: No cycles',
    'Problem a', 'Problem b', 'Problem c', 'Problem d',
  ])
})

inWorld('chosen findings go into the epic already open, under the name it was given', async (w, prisma) => {
  await w.start()
  const key = 'architecture|severity|high'
  const first = await importFindings(w.deps, w.actor, 'req', w.project.id, {
    findingIds: ['b'], groupBy: 'severity', epicTitles: { [key]: 'Prověrka architektury: vysoká' },
  })
  const second = await importFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['c'], groupBy: 'severity' })
  assert.deepEqual([first.epics[0]?.title, second.epics[0]?.taskId], ['Prověrka architektury: vysoká', first.epics[0]?.taskId])

  // A closed epic is finished work: what is found later starts a new one.
  await prisma.task.update({ where: { id: first.epics[0]!.taskId }, data: { status: 'done' } })
  w.state.findings.push(finding('e', { severity: 'high' }))
  const third = await importFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['e'], groupBy: 'severity' })
  assert.notEqual(third.epics[0]?.taskId, first.epics[0]?.taskId)
  await assert.rejects(
    importFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['gone', 'b'], groupBy: 'none' }),
    hasCode('FINDING_NOT_FOUND'))
})

inWorld('the next review remembers what was decided, and asks again about a problem whose ticket was closed', async (w, prisma) => {
  await w.start()
  await importFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['a', 'b'], groupBy: 'none' })
  await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['c'], ignored: true })
  const closed = await prisma.deepTestFindingTicket.findFirstOrThrow({ where: { projectId: w.project.id, findingId: 'b' } })
  await prisma.task.update({ where: { id: closed.taskId }, data: { status: 'done' } })

  // The same problems, found again under new ids.
  await w.start()
  w.state.findings = w.state.findings.slice(0, 4).map((row) => ({ ...row, id: `${row.id}2`, investigation_id: 'inv-job-2', job_id: 'job-2' }))
  const detail = await w.detail()
  assert.deepEqual(detail.findings.map((row) => [row.id, row.decision]), [
    ['a2', 'ticket'], ['b2', 'new'], ['c2', 'ignored'], ['d2', 'new'],
  ])

  assert.deepEqual(await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['a2', 'd2'], ignored: true }),
    { changed: 1, withTicket: 1 })
  assert.deepEqual(await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['c2'], ignored: false }),
    { changed: 1, withTicket: 0 })
  assert.equal((await getFindingDetail(w.deps, w.actor, 'req', w.project.id, 'c2')).finding.decision, 'new')
})

inWorld('one finding gets one ticket, however often it is asked for, and stops being ignored', async (w) => {
  await w.start()
  await ignoreFindings(w.deps, w.actor, 'req', w.project.id, { findingIds: ['d'], ignored: true })
  const first = await ensureFindingTicket(w.deps, w.actor, 'req', w.project.id, 'd')
  const second = await ensureFindingTicket(w.deps, w.actor, 'req', w.project.id, 'd')
  assert.deepEqual([second.taskId, second.key], [first.taskId, first.key])
  assert.equal((await getFindingDetail(w.deps, w.actor, 'req', w.project.id, 'd')).finding.decision, 'ticket')
})
