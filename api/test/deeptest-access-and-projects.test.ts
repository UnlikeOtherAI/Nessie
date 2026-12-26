import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { UoaDeepTestComplianceClient } from '@nessie/runtime'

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
} from '../src/services/deeptest-projects.js'
import {
  addSecurityProjectMember,
  ensureSecurityFindingTicket,
  getSecurityFindingDetail,
} from '../src/services/deeptest-findings.js'
import { fixDueAt, mapInvestigationToReview } from '../src/services/deeptest-mapper.js'
import { canonicalRepoUrl } from '../src/services/deeptest-review-sync.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import {
  actorFor,
  ALICE_ID,
  BOB_ID,
  CAROL_ID,
  createDeepTestWorld,
  ORG_ID,
  PROJECT_ID,
  TASK_ID,
  TEAM_ID,
} from './support/deeptest-world.js'

test('DeepTest service enforces UOA KYC + org contract, isolates security projects, and links DeepTest2 findings to board tickets', async () => {
  const { deps, kycBySub, signContract, storedCredToken, createdBody, state } =
    createDeepTestWorld()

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
  signContract()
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
  assert.equal(created.reviewStarted, true)
  assert.equal(storedCredToken(), 'pat_secret_123')
  // DeepTest2 requires a name, accepts bounded/continuing modes, and picks the inference profile itself.
  assert.equal(typeof createdBody()?.name, 'string')
  assert.equal(createdBody()?.mode, 'bounded')
  assert.equal('title' in (createdBody() ?? {}), false)
  assert.equal('inference' in (createdBody() ?? {}), false)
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
  assert.equal(findingDetail.finding.foundAt, '2026-12-20T12:04:00.000Z')
  assert.equal(findingDetail.finding.fixBy, '2026-12-27T12:04:00.000Z')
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

test('a finding is due on a date, counted from when it was found by the target its severity names', () => {
  const found = '2026-12-20T12:00:00.000Z'
  assert.equal(fixDueAt(found, 'critical'), '2026-12-22T12:00:00.000Z')
  assert.equal(fixDueAt(found, 'high'), '2026-12-27T12:00:00.000Z')
  assert.equal(fixDueAt(found, 'medium'), '2027-01-19T12:00:00.000Z')
  assert.equal(fixDueAt(found, 'low'), '2027-03-20T12:00:00.000Z')
})

test('a waiting review says whether DeepTest paused it or could not finish it', () => {
  const fallback = {
    id: 'inv-1', branch: 'main', commit: null, startedAt: '2026-12-20T12:00:00.000Z', finishedAt: null, state: 'running',
  }
  const read = (status: string) => mapInvestigationToReview({ id: 'inv-1', status }, fallback, 0)
  assert.deepEqual([read('paused').state, read('paused').stuck], ['stuck', 'paused'])
  assert.deepEqual([read('blocked').state, read('blocked').stuck], ['stuck', 'blocked'])
  assert.equal(read('running').stuck, undefined)
})

test('a full repository address is cloned as given on every host, and an owner/name gets its host', () => {
  for (const host of ['github', 'gitlab', 'git'] as const) {
    for (const address of ['https://github.com/northwind/payments.git', 'git@gitlab.com:northwind/payments.git',
      'ssh://git@git.example.com/northwind/payments.git']) {
      assert.equal(canonicalRepoUrl(host, address), address)
    }
  }
  assert.equal(canonicalRepoUrl('github', 'northwind/payments'), 'https://github.com/northwind/payments.git')
  assert.equal(canonicalRepoUrl('gitlab', 'northwind/payments'), 'https://gitlab.com/northwind/payments.git')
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
