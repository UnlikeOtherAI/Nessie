import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { AgentAccessUnavailableError, prepareActorHumanAuthority,
  type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { executorHumanOrganizationRole, executorHumanSharingScope } from '../src/executor-human-authority.js'
import { prepareExecutorCommandAuthority } from '../src/executor-command-authority.js'
import { prepareExecutorSharingPeople, readExecutorSharingPeople } from '../src/executor-sharing-people.js'
import { captureHumanAuthorityReference, matchesCapturedHumanAuthority } from '@nessie/runtime'

const id = '00000000-0000-4000-8000-000000000001'
const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'authority-fixture',
    uoaIdentity: { subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 4,
      assuranceCredentialId: id } } })

test('bound computer access uses current consumed UOA role and never the local role projection', async () => {
  let localReads = 0
  let revoked = false
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    organizationMember: { findUnique: async () => { localReads++; return { role: 'owner' } } },
  } as unknown as PrismaClient
  const decision = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, organizationRole: 'member', teamIds: [id], teamRoles: {}, userId: id } }
  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  const admission = Object.assign(async () => decision, {
    prepare: async () => ({ decision, receipt }),
    consume: async () => revoked ? { status: 'denied' as const, interactionRequired: true } : decision,
  }) as HumanAuthorityAdmission
  const prepared = (await prepareActorHumanAuthority(admission, actor)).actorContext!
  assert.equal(await executorHumanOrganizationRole(prisma, id, id, prepared), 'member')
  await assert.rejects(executorHumanOrganizationRole(prisma, id, id, actor), AgentAccessUnavailableError,
    'bearer roles do not supply a receipt')
  await assert.rejects(executorHumanOrganizationRole(prisma, id, id, JSON.parse(JSON.stringify(prepared))),
    AgentAccessUnavailableError)
  revoked = true
  assert.equal(await executorHumanOrganizationRole(prisma, id, id, prepared), null)
  assert.equal(localReads, 0)
})

test('Computer authority consumption distinguishes retry from revocation and recovers with the same original identity', async () => {
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, organizationRole: 'member', teamIds: [id],
    teamRoles: { team: 'admin' }, userId: id,
  } }
  let status: 'allowed' | 'unavailable' | 'expired' | 'denied' = 'allowed'
  let localReads = 0
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    team: { findFirst: async () => ({ externalTeamId: 'team' }) },
    organizationMember: { findUnique: async () => { localReads++; return { role: 'owner' } } },
  } as unknown as PrismaClient
  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  const admission = Object.assign(async () => allowed, {
    prepare: async (scope: { uoaIdentity?: unknown }) => {
      assert.deepEqual(scope.uoaIdentity, actor.actionContext.uoaIdentity)
      return { decision: allowed, receipt }
    },
    consume: async (_db: unknown, scope: { uoaIdentity?: unknown }, consumed: HumanAuthorityReceipt) => {
      assert.equal(consumed, receipt)
      assert.deepEqual(scope.uoaIdentity, actor.actionContext.uoaIdentity)
      return status === 'allowed' ? allowed : status === 'denied'
        ? { status, interactionRequired: true } : { status }
    },
  }) as HumanAuthorityAdmission
  const prepare = async () => (await prepareActorHumanAuthority(admission, actor)).actorContext!
  let prepared = await prepare()
  assert.equal(await executorHumanOrganizationRole(prisma, id, id, prepared), 'member')
  assert.deepEqual(await executorHumanSharingScope(prisma, prepared), { teamId: id, canManageTeam: true })
  for (const failure of ['unavailable', 'expired'] as const) {
    status = failure
    await assert.rejects(executorHumanOrganizationRole(prisma, id, id, prepared), AgentAccessUnavailableError)
    await assert.rejects(executorHumanSharingScope(prisma, prepared), AgentAccessUnavailableError)
    status = 'allowed'
    prepared = await prepare()
    assert.equal(await executorHumanOrganizationRole(prisma, id, id, prepared), 'member')
  }
  status = 'denied'
  assert.equal(await executorHumanOrganizationRole(prisma, id, id, prepared), null)
  assert.equal(await executorHumanSharingScope(prisma, prepared), undefined)
  assert.equal(await executorHumanOrganizationRole(prisma, id, id), null)
  assert.equal(localReads, 0)
})

test('an unbound installation cannot use a UOA principal as a local administrator', async () => {
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: 'managed-person' }) },
    organizationMember: { findUnique: async () => ({ role: 'owner', deactivatedAt: null }) },
  } as unknown as PrismaClient
  assert.equal(await executorHumanOrganizationRole(prisma, id, id), null)
})

test('a daemon poll prepares only the command original proof and preserves it on an upstream outage', async () => {
  const command = { id, humanAuthority: JSON.parse(JSON.stringify(actor)),
    binding: { executor: { organization: { externalOrgId: 'org' } } } }
  let unavailable = true
  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, organizationRole: 'member', teamIds: [id], teamRoles: {}, userId: id } }
  const admission = Object.assign(async () => allowed, {
    prepare: async (scope: { uoaIdentity?: unknown }) => {
      assert.deepEqual(scope.uoaIdentity, actor.actionContext.uoaIdentity)
      return unavailable ? { decision: { status: 'unavailable' as const } } : { decision: allowed, receipt }
    },
    consume: async () => allowed,
  }) as HumanAuthorityAdmission
  assert.equal(await prepareExecutorCommandAuthority(command, admission), null)
  unavailable = false
  const prepared = await prepareExecutorCommandAuthority(command, admission)
  assert.equal(prepared?.commandId, id)
  assert.ok(prepared?.actorContext)
  assert.deepEqual(await prepareExecutorCommandAuthority({ ...command, humanAuthority: null }, admission),
    { commandId: id })
  assert.equal(await prepareExecutorCommandAuthority(command), null, 'missing application factory cannot admit bound work')
})

test('sharing targets come from the exact current roster and its prepared snapshot cannot cross teams or proofs', async () => {
  const original = [{ userId: id, name: 'Current person' }]
  const prepared = await prepareExecutorSharingPeople(actor, async () => original)
  original[0].name = 'Later mutation'
  const people = readExecutorSharingPeople(prepared, actor)
  assert.equal(people[0].name, 'Current person')
  people[0].name = 'Caller mutation'
  assert.equal(readExecutorSharingPeople(prepared, actor)[0].name, 'Current person')
  const changed = { ...actor, tenant: { ...actor.tenant, teamId: '00000000-0000-4000-8000-000000000002' } }
  assert.throws(() => readExecutorSharingPeople(prepared, changed), { code: 'EXECUTOR_FRESH_VERIFICATION_REQUIRED' })
  const newerLogin = { ...actor, actionContext: { ...actor.actionContext,
    uoaIdentity: { ...actor.actionContext.uoaIdentity!, assuranceCredentialId: '00000000-0000-4000-8000-000000000002' } } }
  assert.throws(() => readExecutorSharingPeople(prepared, newerLogin), { code: 'EXECUTOR_FRESH_VERIFICATION_REQUIRED' })
  assert.throws(() => readExecutorSharingPeople(JSON.parse(JSON.stringify(prepared)), actor),
    { code: 'EXECUTOR_FRESH_VERIFICATION_REQUIRED' })
})

test('durable grant captures omit roles and cannot borrow a later sign-in', () => {
  const captured = captureHumanAuthorityReference(actor)
  assert.equal(JSON.stringify(captured).includes('owner'), false)
  assert.equal(matchesCapturedHumanAuthority(captured, actor), true)
  const agent = { ...actor, actor: { actorType: 'agent' as const, actorId: id },
    actionContext: { ...actor.actionContext, effectiveUserId: id } }
  assert.equal(matchesCapturedHumanAuthority(captured, agent), true, 'delegation retains the same original human')
  const later = { ...actor, actionContext: { ...actor.actionContext,
    uoaIdentity: { ...actor.actionContext.uoaIdentity!, assuranceCredentialId: '00000000-0000-4000-8000-000000000002' } } }
  assert.equal(matchesCapturedHumanAuthority(captured, later), false)
  assert.equal(matchesCapturedHumanAuthority(null, actor), false)
})


test('standing policy author preserves original custody without a local membership projection', async () => {
  const { prepareStandingPolicyAuthor } = await import('../src/executor-standing-policy-binding-checks.js')
  const { consumeActorHumanAuthority } = await import('@nessie/runtime')
  let checks = 0
  const decision = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, organizationRole: 'admin', teamIds: [id], teamRoles: {}, userId: id } }
  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  const admission = Object.assign(async () => decision, {
    prepare: async (scope: { uoaIdentity?: unknown }) => {
      checks++
      assert.deepEqual(scope.uoaIdentity, actor.actionContext.uoaIdentity)
      return { decision, receipt }
    }, consume: async () => decision,
  }) as HumanAuthorityAdmission
  const prisma = { team: { findFirst: async (query: { where: Record<string, unknown> }) => {
    assert.equal('members' in query.where, false)
    return { id }
  } } } as unknown as PrismaClient
  const input = { authorOrigin: { userId: id, organizationId: id, teamId: id,
    uoaIdentity: actor.actionContext.uoaIdentity }, authorUserId: id, organizationId: id, projectId: id }
  const deps = { humanAuthorityAdmission: admission, ticketInFlow: async () => true,
    canEditBoard: async (check: { isOrganizationAdmin?: boolean }) => check.isOrganizationAdmin === true }
  const prepared = await prepareStandingPolicyAuthor(prisma, input, deps)
  assert.ok(prepared)
  assert.equal((await consumeActorHumanAuthority(prisma, prepared)).status, 'allowed')
  assert.equal((await consumeActorHumanAuthority(prisma, JSON.parse(JSON.stringify(prepared)))).status, 'expired')
  assert.equal(await prepareStandingPolicyAuthor(prisma, { ...input, authorUserId: 'different-person' }, deps), null)
  assert.equal(checks, 1)
})
