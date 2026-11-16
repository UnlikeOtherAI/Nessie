import { AuthorizedActionContextSchema } from '@nessie/schemas'
import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission } from '../src/uoa-human-admission.js'
import { preparePrivateTicketOwnerGrant, consumePrivateTicketOwnerGrant,
  carryPrivateTicketOwnerGrant, privateTicketOwnerGrantForActor, withPrivateTicketOwnerGoalReader } from '../src/private-ticket-owner-grant.js'
import type { HumanAuthorityAdmission, HumanAuthorityAdmissionDb, HumanAuthorityReceipt } from '../src/uoa-human-admission.js'

const id = '00000000-0000-4000-8000-000000000001'
const origin = { organizationId: id, teamId: id, userId: id, uoaIdentity: {
  subject: 'owner', organizationId: 'org', teamId: 'team', tokenVersion: 1, assuranceCredentialId: id } }

test('private ticket owner grant consumes only its exact saved source and passed transaction', async () => {
  const db = {} as HumanAuthorityAdmissionDb
  let denied = false
  let consumed = 0
  const decision = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, userId: id, organizationRole: 'member', teamIds: [id], teamRoles: {} } }
  const receipt = {} as HumanAuthorityReceipt
  const admission = Object.assign(async () => decision, {
    prepare: async (scope: unknown) => {
      assert.deepEqual(scope, { organizationId: id, teamId: id, userId: id, uoaIdentity: origin.uoaIdentity })
      return { decision, receipt }
    },
    consume: async (passedDb: unknown, _scope: unknown, passedReceipt: unknown) => {
      assert.equal(passedDb, db)
      assert.equal(passedReceipt, receipt)
      consumed++
      return denied ? { status: 'denied' as const, interactionRequired: true } : decision
    },
  }) as HumanAuthorityAdmission
  const prepared = await preparePrivateTicketOwnerGrant(admission, { origin, ownerUserId: id, triggerId: id })
  assert.ok(prepared.grant)
  const machine = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'ticket-machine',
      purpose: 'ticket.work', ticketWorkId: id, authorizerOrigin: origin } })
  const carried = carryPrivateTicketOwnerGrant(machine, prepared.grant)!
  assert.ok(carried)
  assert.equal(carried.actionContext.effectiveUserId, undefined)
  assert.equal(carried.actionContext.uoaIdentity, undefined)
  assert.equal(privateTicketOwnerGrantForActor(carried), prepared.grant)
  assert.equal(privateTicketOwnerGrantForActor(JSON.parse(JSON.stringify(carried))), undefined)
  assert.equal(privateTicketOwnerGrantForActor({ ...carried, actionContext: { ...carried.actionContext,
    ticketWorkId: '00000000-0000-4000-8000-000000000002' } }), undefined)
  const input = { ownerUserId: id, organizationId: id, teamId: id, origin, triggerId: id }
  assert.equal((await consumePrivateTicketOwnerGrant(db, prepared.grant, input)).status, 'allowed')
  for (const changed of [{ ownerUserId: 'other' }, { teamId: 'other' }, { organizationId: 'other' },
    { triggerId: 'other' }, { origin: { ...origin, uoaIdentity: { ...origin.uoaIdentity,
      assuranceCredentialId: '00000000-0000-4000-8000-000000000002' } } }]) {
    assert.equal((await consumePrivateTicketOwnerGrant(db, prepared.grant, { ...input, ...changed })).status, 'expired')
  }
  assert.equal((await consumePrivateTicketOwnerGrant(db, JSON.parse(JSON.stringify(prepared.grant)), input)).status,
    'expired')
  assert.equal(consumed, 1)
  denied = true
  assert.equal((await consumePrivateTicketOwnerGrant(db, prepared.grant, input)).status, 'denied')
  assert.equal((await preparePrivateTicketOwnerGrant(admission, { origin, ownerUserId: 'other' })).decision.status,
    'denied')
})


test('ticket goal reader is limited to the owning work and original bound proof', async () => {
  let revoked = false, rootMatches = true, reads = 0
  const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
    configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture',
    privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
      .export({ type: 'pkcs8', format: 'pem' }).toString() }
  const db = {
    organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    user: { findUnique: async () => ({ uoaSub: 'owner' }) },
    team: { findFirst: async () => ({ externalOrgId: 'org', externalTeamId: 'team' }),
      findMany: async () => [{ id }] },
    uoaAssuranceCredential: {},
    $queryRaw: async (query: { strings: string[] }) => query.strings.join('').includes('FROM organizations')
      ? [{ externalOrgId: 'org', uoaSub: 'owner', teamExternalOrgId: 'org', externalTeamId: 'team', systemManaged: false }]
      : [{ id, ...origin.uoaIdentity, clientDomain: 'nessie.test',
      revokedAt: revoked ? new Date() : null, expiresAt: new Date(Date.now() + 600_000) }],
    productAccountLink: { findUnique: async () => { throw new Error('No current login adoption') } },
    organizationMember: { findUnique: async () => { throw new Error('No copied membership authority') } },
    agentTicketWork: { findFirst: async () => ({ ownerOrigin: origin, triggerId: id,
      agentId: id, threadId: id, projectId: id, project: { teamId: id } }) },
    run: { count: async () => rootMatches ? 1 : 0 },
  } as unknown as PrismaClient
  const admission = createUoaHumanAdmission(db, { settings, assuranceResolver: async identity => {
    assert.equal(identity.assuranceCredentialId, id)
    return 'exact-original-proof'
  }, resolveHost: async () => ['8.8.8.8'], fetchImpl: async (url: URL) => new Response(JSON.stringify(
    url.pathname === '/org/assurance/validate' ? { ok: true, active: true, assurance_id: id,
      policy_generation: 1, method: 'sso', expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString() }
      : { org: { org_id: 'org', org_role: 'member', teams: ['team'], team_roles: { team: 'member' } } })) })
  const { grant } = await preparePrivateTicketOwnerGrant(admission, { origin, ownerUserId: id, triggerId: id })
  assert.ok(grant)
  const input = { workId: id, rootRunId: id, organizationId: id, teamId: id }
  const read = async (reader: import('@nessie/schemas').AuthorizedActionContext) => {
    reads++
    assert.equal(reader.actor.actorId, id)
    assert.equal(reader.actionContext.uoaIdentity?.assuranceCredentialId, id)
    return 'actual-owner-goal'
  }
  assert.equal(await withPrivateTicketOwnerGoalReader(db, grant, input, read), 'actual-owner-goal')
  rootMatches = false
  assert.equal(await withPrivateTicketOwnerGoalReader(db, grant, input, read), undefined)
  rootMatches = true
  assert.equal(await withPrivateTicketOwnerGoalReader(db, grant, { ...input, teamId: 'sibling' }, read), undefined)
  assert.equal(await withPrivateTicketOwnerGoalReader(db, JSON.parse(JSON.stringify(grant)), input, read), undefined)
  revoked = true
  assert.equal(await withPrivateTicketOwnerGoalReader(db, grant, input, read), undefined)
  assert.equal(reads, 1)
})
