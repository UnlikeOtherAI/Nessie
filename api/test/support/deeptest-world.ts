/**
 * One in-memory organisation for the DeepTest service: UOA compliance answers, a DeepTest engine and
 * the few tables the service touches. Alice is unverified until a test says otherwise.
 */
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { DeepTestClient, UoaDeepTestComplianceClient } from '@nessie/runtime'

import type { DeepTestServiceDeps } from '../../src/services/deeptest-access.js'

export const ORG_ID = '00000000-0000-4000-8000-000000000001'
export const TEAM_ID = '00000000-0000-4000-8000-000000000002'
export const ALICE_ID = '00000000-0000-4000-8000-000000000011'
export const BOB_ID = '00000000-0000-4000-8000-000000000012'
export const CAROL_ID = '00000000-0000-4000-8000-000000000013'
export const PROJECT_ID = '00000000-0000-4000-8000-000000000021'
export const BOARD_ID = '00000000-0000-4000-8000-000000000031'
export const TASK_ID = '00000000-0000-4000-8000-000000000041'

export const actorFor = (userId: string, uoaSub: string): AuthorizedActionContext =>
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

export const createDeepTestWorld = () => {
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

  return {
    deps,
    deepTestClient,
    fakePrisma,
    compliance,
    state,
    kycBySub,
    users,
    signContract: () => {
      signed = true
    },
    storedCredToken: () => storedCredToken,
    createdBody: () => createdBody,
  }
}
