import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { DeepTestClient, DeepTestFindingRow } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { seedBoardTaskTypes } from '@nessie/team-admin'

import type { DeepTestServiceDeps } from '../../src/services/deeptest-access.js'
import { getReviewProjectDetail } from '../../src/services/deeptest-review-detail.js'
import { startProjectReview } from '../../src/services/deeptest-start.js'

/**
 * One team in a real database with an ordinary project, its board and a DeepTest whose reviews find what
 * `state.findings` says.
 */
/** Runs against a real database, and is skipped without one. */
const databaseTest = process.env.DATABASE_URL ? test : test.skip

export const finding = (id: string, over: Partial<DeepTestFindingRow> = {}): DeepTestFindingRow => ({
  id, investigation_id: 'inv-arch', job_id: 'job-1', track: 'architecture', title: `Problem ${id}`,
  statement: `The module does ${id}.`, impact: 'A change breaks two features.', severity: 'medium', status: 'validated',
  requirement_key: 'arch.layers', created_at: '2026-12-26T10:00:00.000Z', provenance: { lineage: `line-${id}` },
  subjects: [{ kind: 'architecture-workflow', key: 'src/orders/api/route.ts:12' }],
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
      finding('a', { severity: 'critical', evidence: [], subjects: [{ kind: 'architecture-workflow', key: 'startup' }] }),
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
      completion: 1, obligations: { total: 4, done: 4, by_status: {} },
      findings: { total: 4, by_severity: {}, by_status: {} },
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
    // As DeepTest lists them: the evidence comes only with a finding read by itself.
    listJobFindings: async () => state.findings.map(({ evidence: _evidence, ...row }) => row),
    listFindings: async () => state.findings.map(({ evidence: _evidence, ...row }) => row),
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
      uoaIdentity: {
        subject: user.uoaSub, tokenVersion: 1, organizationId: org.externalOrgId, teamId: team.externalTeamId,
      },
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

export type World = Awaited<ReturnType<typeof world>>

export const inWorld = (name: string, run: (w: World, prisma: PrismaClient) => Promise<void>) =>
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
