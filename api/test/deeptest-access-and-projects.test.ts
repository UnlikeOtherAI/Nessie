import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { DeepTestClient, UoaDeepTestComplianceClient } from '@nessie/runtime'

import { registerDeepTestRoutes } from '../src/routes/integrations/deeptest.js'
import type { RouteDeps } from '../src/routes/types.js'

import {
  askDeepTestSigner,
  getDeepTestAccess,
  startDeepTestKyc,
  type DeepTestServiceDeps,
} from '../src/services/deeptest-access.js'
import {
  createSecurityProject,
  getSecurityProjectDetail,
  listSecurityProjects,
  startSecurityReview,
} from '../src/services/deeptest-projects.js'
import {
  controlSecurityProjectReview,
  listSecurityProjectReports,
  readSecurityProjectReport,
  requestSecurityProjectReport,
} from '../src/services/deeptest-reports.js'
import { mapFindingAnnouncement } from '../src/services/deeptest-mapper.js'
import {
  addSecurityProjectMember,
  ensureSecurityFindingTicket,
  getSecurityFindingDetail,
} from '../src/services/deeptest-findings.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'

const ORG_ID = '00000000-0000-4000-8000-000000000001'
const TEAM_ID = '00000000-0000-4000-8000-000000000002'
const ALICE_ID = '00000000-0000-4000-8000-000000000011'
const BOB_ID = '00000000-0000-4000-8000-000000000012'
const CAROL_ID = '00000000-0000-4000-8000-000000000013'
const PROJECT_ID = '00000000-0000-4000-8000-000000000021'
const BOARD_ID = '00000000-0000-4000-8000-000000000031'
const TASK_ID = '00000000-0000-4000-8000-000000000041'

const actorFor = (userId: string, uoaSub: string): AuthorizedActionContext =>
  ({
    actor: { actorType: 'user', actorId: userId, role: 'owner' },
    tenant: { organizationId: ORG_ID, teamId: TEAM_ID },
    actionContext: {
      teamId: TEAM_ID,
      uoaIdentity: {
        subject: uoaSub,
        tokenVersion: 4,
        organizationId: 'uoa-org-1',
        teamId: 'uoa-team-1',
      },
    },
  }) as unknown as AuthorizedActionContext

test('DeepTest service enforces UOA KYC + org contract, isolates security projects, and links DeepTest2 findings to board tickets', async () => {
  const kycBySub: Record<string, { state: 'none' | 'verified'; verified_at: string | null; verified_name: string | null }> = {
    'uoa-alice': { state: 'none', verified_at: null, verified_name: null },
    'uoa-bob': { state: 'none', verified_at: null, verified_name: null },
    'uoa-carol': { state: 'verified', verified_at: '2026-12-20T10:00:00.000Z', verified_name: 'Carol' },
  }
  let signed = false

  const compliance: UoaDeepTestComplianceClient = {
    getKycStatus: async (identity, options) => {
      const self = kycBySub[identity.subject] ?? { state: 'none', verified_at: null, verified_name: null }
      const members: Record<string, { state: 'none' | 'verified'; verified_at: string | null }> = {}
      for (const uid of options?.userIds ?? []) {
        const entry = kycBySub[uid] ?? { state: 'none', verified_at: null }
        members[uid] = { state: entry.state, verified_at: entry.verified_at }
      }
      return {
        self: { user_id: identity.subject, ...self, refusal_reason: null },
        members,
      }
    },
    createKycSession: async () => ({
      session_id: 'vs_live_1',
      url: 'https://verify.stripe.com/start/vs_live_1',
      status: 'checking',
    }),
    refreshKycStatus: async (identity) => ({
      self: {
        user_id: identity.subject,
        ...(kycBySub[identity.subject] ?? { state: 'none', verified_at: null, verified_name: null }),
        refusal_reason: null,
      },
    }),
    getOrgContract: async (identity) => ({
      organisation_id: 'uoa-org-1',
      organisation_name: 'Northwind Ltd',
      contract_key: 'deeptest_authorization',
      document: {
        version: '1.0',
        revised_at: '2026-12-20',
        draft: false,
        sha256: 'abc123',
        sections: [{ id: 'auth', title: 'Authorisation', paragraphs: ['Test authorised repos only.'] }],
      },
      agreement: signed
        ? {
            state: 'signed',
            signed_at: '2026-12-20T11:00:00.000Z',
            signed_by_user_id: 'uoa-alice',
            signed_by_name: 'Alice',
            signer_role: 'CTO',
            version: '1.0',
            verification_reference: 'UOA-DT-TEST',
          }
        : { state: 'unsigned' },
      viewer_kyc: {
        user_id: identity.subject,
        ...(kycBySub[identity.subject] ?? { state: 'none', verified_at: null, verified_name: null }),
        refusal_reason: null,
      },
    }),
    signOrgContract: async () => {
      signed = true
      return compliance.getOrgContract(
        { subject: 'uoa-alice', tokenVersion: 4, organizationId: 'uoa-org-1', teamId: 'uoa-team-1' },
        'uoa-org-1',
      )
    },
    askOrgContractSigner: async () =>
      compliance.getOrgContract(
        { subject: 'uoa-alice', tokenVersion: 4, organizationId: 'uoa-org-1', teamId: 'uoa-team-1' },
        'uoa-org-1',
      ),
  }

  let storedCredToken: string | null = null
  let createdBody: Record<string, unknown> | null = null
  const deepTestClient: DeepTestClient = {
    storeSourceCredential: async (_ctx, token) => {
      storedCredToken = token
      return { credential_ref: 'sc_0123456789abcdef0123456789abcdef' }
    },
    createInvestigation: async (_ctx, body) => {
      createdBody = body
      return {
        id: 'inv-1',
        status: 'preparing',
        source: { revision: 'deadbeef12345678', metadata: { ref: 'main' } },
        started_at: '2026-12-20T12:00:00.000Z',
      }
    },
    startInvestigation: async () => ({
      id: 'inv-1',
      status: 'running',
      source: { kind: 'git', display_name: 'git.northwind.test/payments', ref: 'main', revision: 'deadbeef12345678' },
      started_at: '2026-12-20T12:00:00.000Z',
    }),
    listInvestigations: async () => [
      {
        id: 'inv-1',
        status: 'completed',
        source: { kind: 'git', display_name: 'git.northwind.test/payments', ref: 'main', revision: 'deadbeef12345678' },
        started_at: '2026-12-20T12:00:00.000Z',
        finished_at: '2026-12-20T12:05:00.000Z',
      },
      {
        id: 'inv-external-2',
        status: 'running',
        source: { kind: 'git', display_name: 'git.northwind.test/payments', ref: 'release', revision: 'cafebabe99990000' },
        started_at: '2026-12-20T12:10:00.000Z',
      },
    ],
    getInvestigation: async (_ctx, investigationId) =>
      investigationId === 'inv-external-2'
        ? {
            id: 'inv-external-2',
            status: 'running',
            source: { kind: 'git', display_name: 'git.northwind.test/payments', ref: 'release', revision: 'cafebabe99990000' },
            started_at: '2026-12-20T12:10:00.000Z',
            coverage: {
              artifacts: { discovered: 10, in_scope: 8, context: 1, excluded: 1, accounted: 6 },
              obligations: { total: 4, by_status: { satisfied: 2, violated: 1, open: 1 } },
              requirements: [{ key: 'auth.webhook-signature', title: 'Webhook signature verification', total: 2, by_status: { satisfied: 1, violated: 1 } }],
            },
            progress: { findings: { total: 1 } },
          }
        : {
            id: 'inv-1',
            status: 'completed',
            source: { kind: 'git', display_name: 'git.northwind.test/payments', ref: 'main', revision: 'deadbeef12345678' },
            started_at: '2026-12-20T12:00:00.000Z',
            finished_at: '2026-12-20T12:05:00.000Z',
            coverage: {
              artifacts: { discovered: 10, in_scope: 8, context: 1, excluded: 1, accounted: 8 },
              obligations: { total: 4, by_status: { satisfied: 3, violated: 1 } },
            },
          },
    listFindings: async () => [
      {
        id: 'find-1',
        investigation_id: 'inv-1',
        title: 'Missing authorization check on webhook route',
        statement: 'Webhook handler skips signature validation.',
        severity: 'high',
        status: 'validated',
        impact: 'Arbitrary forged events can mutate tenant state.',
        recommendation: 'Verify HMAC signature before parsing JSON.',
        requirement_key: 'auth.webhook-signature',
        created_at: '2026-12-20T12:04:00.000Z',
        subjects: [{ id: 'sub-1', kind: 'file', key: 'src/webhook.ts' }],
      },
    ],
    getFinding: async () => ({
      ...(await deepTestClient.listFindings(
        {} as Parameters<DeepTestClient['listFindings']>[0],
        'inv-1',
      ))[0]!,
      evidence: [
        {
          artifact_path: 'src/webhook.ts',
          verification: 'verified',
          locator: { path: 'src/webhook.ts', start_line: 12, end_line: 18 },
          summary: 'app.post("/hook", (req) => handle(req.body))',
        },
      ],
    }),
    getCoverage: async () => ({
      artifacts: { discovered: 10, in_scope: 8, context: 1, excluded: 1, accounted: 8 },
      limitations: [],
    }),
    listRequirements: async () => [
      {
        id: 'req-1',
        key: 'auth.webhook-signature',
        title: 'Webhook signature verification',
        obligations: { total: 2, by_status: { satisfied: 1, violated: 1 } },
      },
    ],
    listPacks: async () => [{ name: 'software-security', version: '1.0.0', digest: 'sha256:1' }],
  }

  const users = new Map([
    [ALICE_ID, { id: ALICE_ID, displayName: 'Alice', email: 'alice@northwind.test', uoaSub: 'uoa-alice' }],
    [BOB_ID, { id: BOB_ID, displayName: 'Bob', email: 'bob@northwind.test', uoaSub: 'uoa-bob' }],
    [CAROL_ID, { id: CAROL_ID, displayName: 'Carol', email: 'carol@northwind.test', uoaSub: 'uoa-carol' }],
  ])

  type MockProject = {
    id: string
    name: string
    organizationId: string
    teamId: string
    visibility: string
    isSecurityProject: boolean
    channelVisibility?: string
    deletedAt: Date | null
    archivedAt: Date | null
    createdAt: Date
    updatedAt: Date
    _count: { channels: number; members: number }
  }
  type MockReview = {
    id: string
    projectId: string
    organizationId: string
    investigationId: string
    packName: string
    branch: string
    commit: string | null
    state: string
    startedByUserId: string
    startedAt: Date
    finishedAt: Date | null
  }
  type MockTicket = {
    findingId: string
    taskId: string
    task: { id: string; status: string }
  }
  const state: {
    project: MockProject | null
    securityProject: Record<string, unknown> | null
    members: Array<{ userId: string; role: string; createdAt: Date }>
    reviews: MockReview[]
    tickets: MockTicket[]
  } = { project: null, securityProject: null, members: [], reviews: [], tickets: [] }

  const fakePrisma = {
    organization: {
      findUnique: async () => ({ id: ORG_ID, name: 'Northwind Ltd', externalOrgId: 'uoa-org-1' }),
    },
    team: {
      findUnique: async () => ({ id: TEAM_ID, externalTeamId: 'uoa-team-1' }),
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null,
    },
    projectMember: {
      findMany: async ({ where }: { where: { userId: string } }) =>
        state.project && state.members.some((m) => m.userId === where.userId)
          ? [
              {
                createdAt: new Date('2026-12-20T11:30:00.000Z'),
                project: {
                  id: state.project.id,
                  name: state.project.name,
                  members: [{ user: users.get(ALICE_ID) }],
                },
              },
            ]
          : [],
    },
    project: {
      create: async ({
        data,
      }: {
        data: {
          name: string
          organizationId: string
          teamId: string
          visibility: string
          isSecurityProject: boolean
          channels?: { create?: { visibility?: string } }
          members: { create: Array<{ userId: string; role: string }> }
        }
      }) => {
        state.project = {
          id: PROJECT_ID,
          name: data.name,
          organizationId: data.organizationId,
          teamId: data.teamId,
          visibility: data.visibility,
          isSecurityProject: data.isSecurityProject,
          channelVisibility: data.channels?.create?.visibility,
          deletedAt: null,
          archivedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          _count: { channels: 1, members: data.members.create.length },
        }
        state.members = data.members.create.map((m) => ({
          userId: m.userId,
          role: m.role,
          createdAt: new Date(),
        }))
        return state.project
      },
      findMany: async ({ where }: { where: { members?: { some?: { userId?: string } } } }) => {
        if (!state.project) return []
        const uid = where.members?.some?.userId
        if (uid && !state.members.some((m) => m.userId === uid)) return []
        return [
          {
            ...state.project,
            securityProject: state.securityProject,
            securityProjectReviews: [...state.reviews],
            members: state.members.map((m) => ({ ...m, user: users.get(m.userId) })),
          },
        ]
      },
      findFirst: async ({ where }: { where: { id?: string; members?: { some?: { userId?: string } } } }) => {
        if (!state.project || where.id !== state.project.id) return null
        const uid = where.members?.some?.userId
        if (uid && !state.members.some((m) => m.userId === uid)) return null
        return {
          ...state.project,
          securityProject: state.securityProject,
          securityProjectReviews: [...state.reviews],
          securityFindingTickets: [...state.tickets],
          members: state.members.map((m) => ({ ...m, user: users.get(m.userId) })),
        }
      },
    },
    board: {
      count: async () => 0,
      create: async () => ({ id: BOARD_ID, projectId: PROJECT_ID, organizationId: ORG_ID }),
      findFirst: async () => ({ id: BOARD_ID }),
    },
    boardColumn: { createMany: async () => ({ count: 3 }) },
    taskType: { createMany: async () => ({ count: 2 }), findMany: async () => [] },
    securityProject: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        state.securityProject = { ...data }
        return state.securityProject
      },
      update: async ({ data }: { data: Record<string, unknown> }) => {
        state.securityProject = { ...state.securityProject, ...data }
        return state.securityProject
      },
    },
    securityProjectReview: {
      findMany: async () =>
        state.reviews.map((r) => ({ projectId: r.projectId, investigationId: r.investigationId })),
      create: async ({ data }: { data: Omit<MockReview, 'id' | 'finishedAt'> & { finishedAt?: Date | null } }) => {
        const row: MockReview = { id: `rev-${state.reviews.length + 1}`, finishedAt: null, ...data }
        state.reviews.unshift(row)
        return row
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<MockReview> }) => {
        const row = state.reviews.find((r) => r.id === where.id)
        if (row) Object.assign(row, data)
        return row
      },
    },
    task: {
      create: async ({ data }: { data: Record<string, unknown> }) => ({ id: TASK_ID, status: 'todo', ...data }),
    },
    securityFindingTicket: {
      create: async ({ data }: { data: { findingId: string; taskId: string } }) => {
        const row: MockTicket = { ...data, task: { id: TASK_ID, status: 'todo' } }
        state.tickets.push(row)
        return row
      },
    },
    $transaction: async <T>(fn: (tx: typeof fakePrisma) => Promise<T>) => fn(fakePrisma),
  }

  const deps: DeepTestServiceDeps = {
    prisma: fakePrisma as unknown as DeepTestServiceDeps['prisma'],
    encryptionKeyRing: { activeVersion: 'v1', keys: { v1: 'test-encryption-key-material-32bytes!' } },
    personDisplays: { resolve: async () => [] } as unknown as DeepTestServiceDeps['personDisplays'],
    uoaCompliance: compliance,
    deepTestIdentity: null,
    deepTestClient,
  }

  // 1. Unverified Alice cannot create a security project yet.
  const initial = await getDeepTestAccess(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-1')
  assert.equal(initial.access.identity.state, 'none')
  assert.equal(initial.access.agreement.state, 'unsigned')
  await assert.rejects(
    () =>
      createSecurityProject(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-2', {
        name: 'Payments API',
        host: 'git',
        repository: 'https://git.northwind.test/payments.git',
        branch: 'main',
        token: 'pat_secret_123',
        userIds: [BOB_ID],
      }),
    /Verify your identity/,
  )

  // 2. Start KYC returns Stripe Identity URL.
  const session = await startDeepTestKyc(
    deps,
    actorFor(ALICE_ID, 'uoa-alice'),
    'req-3',
    'https://app.nessie.works/dev/deeptest?kyc=return',
  )
  assert.match(session.url, /verify\.stripe\.com/)

  // 3. Alice completes KYC and signs the org contract -> creates security project inviting unverified Bob.
  kycBySub['uoa-alice'] = {
    state: 'verified',
    verified_at: '2026-12-20T10:30:00.000Z',
    verified_name: 'Alice',
  }
  signed = true
  const created = await createSecurityProject(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-4', {
    name: 'Payments API',
    host: 'git',
    repository: 'https://git.northwind.test/payments.git',
    branch: 'main',
    token: 'pat_secret_123',
    userIds: [BOB_ID],
  })
  assert.equal(created.projectId, PROJECT_ID)
  assert.equal(created.investigationId, 'inv-1')
  assert.equal(storedCredToken, 'pat_secret_123')
  // DeepTest2 requires a name, accepts bounded/continuing modes, and picks the inference profile itself.
  assert.equal(typeof createdBody?.name, 'string')
  assert.equal(createdBody?.mode, 'bounded')
  assert.equal('title' in (createdBody ?? {}), false)
  assert.equal('inference' in (createdBody ?? {}), false)
  assert.equal(state.project.isSecurityProject, true)
  assert.equal(state.project.visibility, 'protected')
  assert.equal(state.project.channelVisibility, 'protected')

  // 4. Invited unverified Bob sees locked waiting stub and is refused project detail.
  const bobList = await listSecurityProjects(deps, actorFor(BOB_ID, 'uoa-bob'), 'req-5')
  assert.equal(bobList.locked, true)
  assert.equal(bobList.projects.length, 0)
  assert.equal(bobList.waiting.length, 1)
  assert.equal(bobList.waiting[0]?.name, 'Payments API')
  await assert.rejects(
    () => getSecurityProjectDetail(deps, actorFor(BOB_ID, 'uoa-bob'), 'req-6', PROJECT_ID),
    (err: { code?: string; statusCode?: number }) => err.code === 'DEEPTEST_KYC_REQUIRED' && err.statusCode === 403,
  )

  // 5. Verified outsider Carol (not a member) gets 404 — zero vulnerability leakage.
  await assert.rejects(
    () => getSecurityProjectDetail(deps, actorFor(CAROL_ID, 'uoa-carol'), 'req-7', PROJECT_ID),
    (err: { code?: string; statusCode?: number }) => err.code === 'SECURITY_PROJECT_NOT_FOUND' && err.statusCode === 404,
  )

  // 6. Verified member Alice reads project detail (which adopts external DeepTest2 jobs and syncs snapshots),
  //    finding detail, and creates a real Board ticket.
  const detail = await getSecurityProjectDetail(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-8', PROJECT_ID)
  assert.equal(detail.reviews.length, 2)
  assert.equal(detail.reviews[0]?.id, 'inv-external-2')
  assert.equal(detail.reviews[0]?.branch, 'release')
  assert.equal(detail.reviews[0]?.parts[0]?.done, 3)
  assert.equal(detail.reviews[0]?.parts[0]?.total, 4)
  assert.equal(detail.reviews[1]?.id, 'inv-1')
  assert.equal(detail.reviews[1]?.finishedAt, '2026-12-20T12:05:00.000Z')
  assert.equal(detail.findings.length, 1)
  assert.equal(detail.findings[0]?.where, 'src/webhook.ts')
  assert.equal(detail.project.open.high, 1)
  assert.equal(detail.coverage?.files.total, 10)
  assert.equal(detail.coverage?.files.checked, 8)
  const findingDetail = await getSecurityFindingDetail(
    deps,
    actorFor(ALICE_ID, 'uoa-alice'),
    'req-9',
    PROJECT_ID,
    'find-1',
  )
  assert.equal(findingDetail.finding.evidence[0]?.verified, true)
  assert.equal(findingDetail.finding.evidence[0]?.lines[0], 'app.post("/hook", (req) => handle(req.body))')
  const ticket = await ensureSecurityFindingTicket(
    deps,
    actorFor(ALICE_ID, 'uoa-alice'),
    'req-10',
    PROJECT_ID,
    'find-1',
  )
  assert.equal(ticket.taskId, TASK_ID)
  assert.equal(ticket.boardPath, `/projects/${PROJECT_ID}/board`)
})

test('createRequestHelpers blocks org-admin non-members and unverified members from security project boards/tasks', async () => {
  const kycBySub: Record<string, 'none' | 'verified'> = {
    'uoa-alice': 'verified',
    'uoa-bob': 'none',
    'uoa-carol': 'verified',
  }
  const members = new Set([ALICE_ID, BOB_ID])
  const mockPrisma = {
    project: {
      count: async ({
        where,
      }: {
        where?: {
          OR?: Array<{ members?: { some?: { userId?: string } } }>
          members?: { some?: { userId?: string } }
        }
      }) => {
        // Verify org-admin arm never bypasses membership for isSecurityProject: true.
        if (where?.OR) {
          const memberClause = where.OR.find((c) => c.members?.some?.userId)
          const uid = memberClause?.members?.some?.userId
          return uid && members.has(uid) ? 1 : 0
        }
        const uid = where?.members?.some?.userId
        return uid && members.has(uid) ? 1 : 0
      },
      findUnique: async () => ({ isSecurityProject: true }),
    },
  } as unknown as Parameters<typeof createRequestHelpers>[0]
  const compliance: Pick<UoaDeepTestComplianceClient, 'getKycStatus'> = {
    getKycStatus: async (identity) => ({
      self: {
        user_id: identity.subject,
        state: kycBySub[identity.subject] ?? 'none',
        verified_at: null,
        verified_name: null,
        refusal_reason: null,
      },
      members: {},
    }),
  }

  const helpers = createRequestHelpers(mockPrisma, undefined, compliance as UoaDeepTestComplianceClient)

  // Verified member Alice: allowed
  assert.equal(await helpers.isProjectAccessibleToActor(actorFor(ALICE_ID, 'uoa-alice'), PROJECT_ID), true)
  assert.equal(await helpers.canActorModifyProject(actorFor(ALICE_ID, 'uoa-alice'), PROJECT_ID), true)
  // Unverified invited member Bob: denied even though he is a ProjectMember
  assert.equal(await helpers.isProjectAccessibleToActor(actorFor(BOB_ID, 'uoa-bob'), PROJECT_ID), false)
  assert.equal(await helpers.canActorModifyProject(actorFor(BOB_ID, 'uoa-bob'), PROJECT_ID), false)
  // Verified org-owner Carol who is NOT a member: denied
  assert.equal(await helpers.isProjectAccessibleToActor(actorFor(CAROL_ID, 'uoa-carol'), PROJECT_ID), false)
  assert.equal(await helpers.canActorModifyProject(actorFor(CAROL_ID, 'uoa-carol'), PROJECT_ID), false)
})

test('multi-track jobs (security, decepticon, architecture), DB reports API, and live WS finding announcements', async () => {
  const compliance: UoaDeepTestComplianceClient = {
    getKycStatus: async (identity) => ({
      self: {
        user_id: identity.subject,
        state: 'verified',
        verified_at: '2026-12-20T10:00:00.000Z',
        verified_name: 'Alice',
        refusal_reason: null,
      },
      members: {},
    }),
    createKycSession: async () => ({ session_id: 's1', url: 'https://verify.stripe.com/s1', status: 'verified' }),
    refreshKycStatus: async (identity) => ({
      self: {
        user_id: identity.subject,
        state: 'verified',
        verified_at: '2026-12-20T10:00:00.000Z',
        verified_name: 'Alice',
        refusal_reason: null,
      },
    }),
    getOrgContract: async (identity) => ({
      organisation_id: 'uoa-org-1',
      organisation_name: 'Northwind Ltd',
      contract_key: 'deeptest_authorization',
      document: { version: '1.0', revised_at: '2026-12-20', draft: false, sha256: 'abc', sections: [] },
      agreement: {
        state: 'signed',
        signed_at: '2026-12-20T10:00:00.000Z',
        signed_by_user_id: 'uoa-alice',
        signed_by_name: 'Alice',
        signer_role: 'CTO',
        version: '1.0',
        verification_reference: 'REF-1',
      },
      viewer_kyc: {
        user_id: identity.subject,
        state: 'verified',
        verified_at: '2026-12-20T10:00:00.000Z',
        verified_name: 'Alice',
        refusal_reason: null,
      },
    }),
    signOrgContract: async () => { throw new Error('unused') },
    askOrgContractSigner: async () => { throw new Error('unused') },
  }

  let requestedTracks: string[] = []
  let controlledAction: string | null = null
  const mockJob = {
    id: 'job-1',
    name: 'Payments API (main)',
    status: 'running',
    status_reason: null,
    source: { kind: 'git', display_name: 'payments', ref: 'main', revision: 'cafebabe1234' },
    selected_tracks: ['security', 'decepticon', 'architecture'] as ('security' | 'decepticon' | 'architecture')[],
    tracks: [
      {
        track: 'security' as const,
        investigation_id: 'inv-sec',
        pack: { name: 'software-security-fast', version: '1', title: 'Security' },
        status: 'running',
        status_reason: null,
        started_at: '2026-12-21T00:00:00.000Z',
        finished_at: null,
        completion: 0.5,
        obligations: { total: 10, done: 5, by_status: { satisfied: 5, pending: 5 } },
        findings: { total: 1, by_severity: { high: 1 }, by_status: { validated: 1 } },
        work_items: { total: 2, by_status: { leased: 1, succeeded: 1 } },
        workers: { active: 2, gone: 0 },
        reports: [],
      },
      {
        track: 'decepticon' as const,
        investigation_id: 'inv-dec',
        pack: { name: 'software-security-fast', version: '1', title: 'Decepticon' },
        status: 'running',
        status_reason: null,
        started_at: '2026-12-21T00:00:00.000Z',
        finished_at: null,
        completion: 0.35,
        obligations: { total: 0, done: 0, by_status: {} },
        findings: { total: 0, by_severity: {}, by_status: {} },
        work_items: { total: 0, by_status: {} },
        workers: { active: 0, gone: 0 },
        decepticon: { status: 'running', detail: { stage: 'scanning', progress_pct: 35 } },
        reports: [],
      },
      {
        track: 'architecture' as const,
        investigation_id: 'inv-arch',
        pack: { name: 'software-architecture', version: '1', title: 'Architecture' },
        status: 'completed',
        status_reason: null,
        started_at: '2026-12-21T00:00:00.000Z',
        finished_at: '2026-12-21T00:05:00.000Z',
        completion: 1,
        obligations: { total: 4, done: 4, by_status: { satisfied: 4 } },
        findings: { total: 1, by_severity: { medium: 1 }, by_status: { validated: 1 } },
        work_items: { total: 1, by_status: { succeeded: 1 } },
        workers: { active: 0, gone: 0 },
        reports: [],
      },
    ],
    findings_total: 2,
    findings_by_severity: { high: 1, medium: 1 },
    reports_ready: 1,
    created_at: '2026-12-21T00:00:00.000Z',
    started_at: '2026-12-21T00:00:00.000Z',
    finished_at: null,
  }

  const reportRow = {
    id: 'rep-1',
    investigation_id: 'inv-arch',
    job_id: 'job-1',
    track: 'architecture' as const,
    format: 'html',
    status: 'ready' as const,
    content_type: 'text/html; charset=utf-8',
    size_bytes: 2048,
    digest: 'abc123',
    error: null,
    created_at: '2026-12-21T00:05:00.000Z',
    completed_at: '2026-12-21T00:05:02.000Z',
  }

  const deepTestClient: DeepTestClient = {
    storeSourceCredential: async () => ({ credential_ref: 'sc_1' }),
    createInvestigation: async () => { throw new Error('should use createJob') },
    startInvestigation: async () => { throw new Error('should use createJob') },
    getInvestigation: async () => { throw new Error('should use getJob') },
    listFindings: async () => [],
    getFinding: async () => ({
      id: 'find-arch-1',
      investigation_id: 'inv-arch',
      job_id: 'job-1',
      track: 'architecture',
      title: 'Circular dependency between domain and transport',
      severity: 'medium',
      status: 'validated',
    }),
    getCoverage: async () => ({ artifacts: { total: 10, accounted: 10 } }),
    listRequirements: async () => [],
    listPacks: async () => [],
    createJob: async (_ctx, body) => {
      requestedTracks = body.tracks
      return mockJob
    },
    getJob: async () => mockJob,
    listJobFindings: async () => [
      { id: 'find-sec-1', investigation_id: 'inv-sec', job_id: 'job-1', track: 'security', title: 'SQL injection', severity: 'high', status: 'validated' },
      { id: 'find-arch-1', investigation_id: 'inv-arch', job_id: 'job-1', track: 'architecture', title: 'Circular dependency', severity: 'medium', status: 'validated' },
    ],
    listJobReports: async () => [reportRow],
    requestJobReports: async () => ({ reports: [{ ...reportRow, id: 'rep-2', status: 'requested' }] }),
    controlJob: async (_ctx, _jobId, action) => {
      controlledAction = action
      return mockJob
    },
    getReportContent: async () => ({
      contentType: 'text/html; charset=utf-8',
      contentDisposition: null,
      body: Buffer.from('<h1>Architecture Report</h1>'),
    }),
    downloadReport: async () => ({
      contentType: 'text/html; charset=utf-8',
      contentDisposition: 'attachment; filename="arch.html"',
      body: Buffer.from('<h1>Architecture Report</h1>'),
    }),
  }

  const reviewRows: any[] = []
  const projectRecord: any = {
    id: PROJECT_ID,
    name: 'Payments API',
    organizationId: ORG_ID,
    teamId: TEAM_ID,
    isSecurityProject: true,
    deletedAt: null,
    securityProject: {
      projectId: PROJECT_ID,
      repositoryHost: 'git',
      repositoryLabel: 'https://git.northwind.test/payments.git',
      repositoryUrl: 'https://git.northwind.test/payments.git',
      branch: 'main',
      encryptedGitToken: null,
      defaultTracks: ['security', 'decepticon', 'architecture'],
      decepticonTarget: 'https://staging.northwind.test',
      decepticonWorkspace: '/ws/northwind',
      latestInvestigationId: 'inv-sec',
      latestJobId: 'job-1',
    },
    securityProjectReviews: reviewRows,
    securityFindingTickets: [],
    members: [{ userId: ALICE_ID, user: { id: ALICE_ID, displayName: 'Alice', email: 'alice@test', uoaSub: 'uoa-alice' } }],
  }

  const mockPrisma: any = {
    $transaction: async (fn: any) => fn(mockPrisma),
    organization: {
      findUnique: async () => ({ id: ORG_ID, name: 'Northwind Ltd', externalOrgId: 'uoa-org-1' }),
    },
    team: {
      findUnique: async () => ({ id: TEAM_ID, externalTeamId: 'uoa-team-1' }),
    },
    user: {
      findUnique: async () => ({ id: ALICE_ID, displayName: 'Alice', email: 'alice@test', uoaSub: 'uoa-alice' }),
    },
    project: { findFirst: async () => projectRecord },
    securityProjectReview: {
      create: async ({ data }: any) => {
        const created = { id: 'rev-1', ...data, finishedAt: null }
        reviewRows.unshift(created)
        return created
      },
    },
    securityProject: {
      update: async ({ data }: any) => {
        Object.assign(projectRecord.securityProject, data)
        return projectRecord.securityProject
      },
    },
  }

  const deps: DeepTestServiceDeps = {
    prisma: mockPrisma,
    encryptionKeyRing: { primary: { id: 'k1', key: Buffer.alloc(32, 1) }, keys: new Map([['k1', Buffer.alloc(32, 1)]]) } as any,
    personDisplays: { getByUserIds: async () => new Map() } as any,
    uoaCompliance: compliance,
    deepTestClient,
    deepTestIdentity: null,
  }

  const started = await startSecurityReview(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-mt-1', PROJECT_ID, {
    tracks: ['security', 'decepticon', 'architecture'],
    decepticon: { target: 'https://staging.northwind.test' },
  })
  assert.equal(started.jobId, 'job-1')
  assert.deepEqual(requestedTracks, ['security', 'decepticon', 'architecture'])

  const detail = await getSecurityProjectDetail(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-mt-2', PROJECT_ID)
  assert.equal(detail.project.review?.parts.length, 3)
  assert.deepEqual(detail.project.review?.parts.map((p) => p.kind), ['security', 'decepticon', 'architecture'])
  assert.equal(detail.project.review?.parts[1]?.decepticonStage, 'scanning')
  assert.equal(detail.findings.length, 2)
  assert.deepEqual(detail.findings.map((f) => f.track), ['security', 'architecture'])
  assert.equal(detail.reports.length, 1)
  assert.equal(detail.reports[0]?.id, 'rep-1')
  assert.equal(detail.liveWsPath, `/api/v1/integrations/deeptest/projects/${PROJECT_ID}/ws`)

  const listedReports = await listSecurityProjectReports(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-mt-3', PROJECT_ID)
  assert.equal(listedReports.length, 1)
  const reqReports = await requestSecurityProjectReport(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-mt-4', PROJECT_ID, {
    format: 'html',
    track: 'architecture',
  })
  assert.equal(reqReports[0]?.id, 'rep-2')

  const inline = await readSecurityProjectReport(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-mt-5', PROJECT_ID, 'rep-1', 'content')
  assert.match(inline.body.toString(), /Architecture Report/)

  await controlSecurityProjectReview(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-mt-6', PROJECT_ID, {
    action: 'pause',
    track: 'security',
  })
  assert.equal(controlledAction, 'pause')

  const announcement = mapFindingAnnouncement({
    event_seq: 42,
    event_type: 'finding.proposed',
    at: '2026-12-21T00:03:00.000Z',
    job_id: 'job-1',
    track: 'decepticon',
    investigation_id: 'inv-dec',
    finding_id: 'find-dec-1',
    title: 'Admin auth bypass',
    severity: 'critical',
    status: 'proposed',
    subjects: [{ kind: 'file', key: 'src/admin.ts' }],
  })
  assert.equal(announcement.track, 'decepticon')
  assert.equal(announcement.severity, 'critical')
  assert.equal(announcement.where, 'src/admin.ts')
})

test('DeepTest rejects cross-team or guest userIds when selected-team roster is wired', async () => {
  const users = new Map([
    [ALICE_ID, { id: ALICE_ID, displayName: 'Alice', email: 'alice@northwind.test', uoaSub: 'uoa-alice' }],
    [CAROL_ID, { id: CAROL_ID, displayName: 'Carol', email: 'carol@other-team.test', uoaSub: 'uoa-carol' }],
  ])
  const compliance: Pick<UoaDeepTestComplianceClient, 'getOrgContract' | 'askOrgContractSigner'> = {
    getOrgContract: async () => ({
      organisation_id: 'uoa-org-1',
      organisation_name: 'Northwind Ltd',
      contract_key: 'deeptest_authorization',
      document: { version: '1.0', revised_at: '2026-12-20', draft: false, sha256: 'abc', sections: [] },
      agreement: {
        state: 'signed',
        signed_at: '2026-12-20T11:00:00.000Z',
        signed_by_user_id: 'uoa-alice',
        signed_by_name: 'Alice',
        signer_role: 'CTO',
        version: '1.0',
        verification_reference: 'UOA-DT-TEST',
      },
      viewer_kyc: { user_id: 'uoa-alice', state: 'verified', verified_at: '2026-12-20T10:00:00.000Z',
        verified_name: 'Alice', refusal_reason: null },
    }),
    askOrgContractSigner: async () => { throw new Error('must not notify foreign user') },
  }
  const fakePrisma = {
    organization: { findUnique: async () => ({ id: ORG_ID, name: 'Northwind Ltd', externalOrgId: 'uoa-org-1' }) },
    team: { findUnique: async () => ({ id: TEAM_ID, externalTeamId: 'uoa-team-1' }) },
    user: { findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null },
    project: {
      findFirst: async () => ({
        id: PROJECT_ID, name: 'Payments API', organizationId: ORG_ID, teamId: TEAM_ID,
        securityProject: { projectId: PROJECT_ID },
        members: [{ userId: ALICE_ID, role: 'owner', user: users.get(ALICE_ID) }],
      }),
    },
    projectMember: { upsert: async () => { throw new Error('must not add foreign member') } },
  }
  const deps: DeepTestServiceDeps = {
    prisma: fakePrisma as unknown as DeepTestServiceDeps['prisma'],
    encryptionKeyRing: { activeVersion: 'v1', keys: { v1: 'test-encryption-key-material-32bytes!' } },
    personDisplays: { resolve: async () => [] } as unknown as DeepTestServiceDeps['personDisplays'],
    uoaCompliance: compliance as UoaDeepTestComplianceClient,
    deepTestIdentity: null,
    // Only Alice is a non-guest member of the caller's selected team; Carol is in another team or a guest.
    resolveSelectedTeamSubjects: async () => new Set(['uoa-alice']),
  }
  const isNotFound = (err: { code?: string; statusCode?: number }) =>
    err.code === 'USER_NOT_FOUND' && err.statusCode === 404

  await assert.rejects(
    () => createSecurityProject(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-foreign-1', {
      name: 'Payments API', host: 'git', repository: 'https://git.northwind.test/payments.git',
      branch: 'main', token: 'pat_secret_123', userIds: [CAROL_ID],
    }),
    isNotFound,
  )
  await assert.rejects(
    () => addSecurityProjectMember(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-foreign-2', PROJECT_ID, CAROL_ID),
    isNotFound,
  )
  await assert.rejects(
    () => askDeepTestSigner(deps, actorFor(ALICE_ID, 'uoa-alice'), 'req-foreign-3', CAROL_ID),
    isNotFound,
  )
})

test(
  'POST /api/v1/integrations/deeptest/kyc/start admits native API callback path only on configured API origin',
  async (t) => {
  const seenReturnUrls: string[] = []
  const app = Fastify({ logger: false })
  t.after(() => app.close())

  const fakePrisma = {
    organization: { findUnique: async () => ({ id: ORG_ID, name: 'Northwind Ltd', externalOrgId: 'uoa-org-1' }) },
    team: { findUnique: async () => ({ id: TEAM_ID, externalTeamId: 'uoa-team-1' }) },
    user: {
      findUnique: async () => ({
        id: ALICE_ID, displayName: 'Alice', email: 'alice@northwind.test', uoaSub: 'uoa-alice',
      }),
    },
  }
  const uoaDeepTestCompliance: Pick<UoaDeepTestComplianceClient, 'createKycSession'> = {
    createKycSession: async (_identity, returnUrl) => {
      seenReturnUrls.push(returnUrl)
      return { session_id: 'vs_native_1', url: 'https://verify.stripe.com/start/vs_native_1', status: 'checking' }
    },
  }

  registerDeepTestRoutes(app, {
    allowedCorsOrigins: new Set(['https://nessie.works', 'https://app.nessie.works']),
    config: { mode: 'hosted', api: { publicUrl: 'https://api.nessie.works' } },
    encryptionKeyRing: { activeVersion: 'v1', keys: { v1: 'test-encryption-key-material-32bytes!' } },
    personDisplays: { resolve: async () => [] },
    prisma: fakePrisma,
    requireActorContext: () => actorFor(ALICE_ID, 'uoa-alice'),
    requireUserActor: () => true,
    teamHostBaseDomain: 'nessie.works',
    uoaDeepTestCompliance,
  } as unknown as RouteDeps)

  const postStart = (returnUrl: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/integrations/deeptest/kyc/start',
      payload: { returnUrl },
    })

  // Both iOS and Android submit the native KYC callback on the configured API origin.
  for (const allowed of [
    'https://api.nessie.works/api/v1/integrations/deeptest/kyc/return?app=ios&state=state-1',
    'https://api.nessie.works/api/v1/integrations/deeptest/kyc/return?app=android&state=state-2',
    'https://app.nessie.works/dev/deeptest?kyc=return',
    'https://team.org.nessie.works/dev/deeptest?kyc=return',
  ]) {
    const res = await postStart(allowed)
    assert.equal(res.statusCode, 201, `expected 201 for ${allowed}, got ${res.statusCode}: ${res.body}`)
  }
  assert.equal(seenReturnUrls.length, 4)

  // Non-callback paths on the API origin, plaintext http, credentials, and foreign origins stay refused.
  for (const refused of [
    'https://api.nessie.works/dev/deeptest?kyc=return',
    'https://api.nessie.works/api/v1/integrations/deeptest/kyc/return/extra',
    'https://api.nessie.works/api/v1/integrations/deeptest/kyc/return/../other',
    'http://api.nessie.works/api/v1/integrations/deeptest/kyc/return?app=ios&state=state-3',
    'https://user:pass@api.nessie.works/api/v1/integrations/deeptest/kyc/return?app=ios&state=state-4',
    'https://evil.example/api/v1/integrations/deeptest/kyc/return?app=ios&state=state-5',
  ]) {
    const res = await postStart(refused)
    assert.equal(res.statusCode, 400, `expected 400 for ${refused}, got ${res.statusCode}: ${res.body}`)
  }
  assert.equal(seenReturnUrls.length, 4)
})
