import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type TeamMemberRecord } from '@nessie/schemas'
import type { UoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { eligibleCommsAssignees, eligibleCommsResponders } from '../src/services/comms/access.js'

const id = '00000000-0000-4000-8000-000000000001'
const identity = { subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 1,
  assuranceCredentialId: id }
const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'comms-test', uoaIdentity: identity } })

test('comms assignees use the exact current roster without profile or membership mirrors', async () => {
  let rosterReads = 0
  const now = new Date()
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    team: { findFirst: async () => ({ externalTeamId: 'team' }) },
    user: {
      findFirst: async () => null,
      upsert: async (query: { create: Record<string, unknown> }) => {
        assert.deepEqual(query.create, { uoaSub: 'person', email: null, displayName: null })
        return { id, uoaSub: 'person' }
      },
      findMany: async (query: { where: Record<string, unknown>; select: Record<string, unknown> }) => {
        assert.equal('organizationMembers' in query.where, false)
        assert.equal('displayName' in query.select, false)
        return [{ id, uoaSub: 'person', createdAt: now, updatedAt: now, statuses: [], channelMembers: [] }]
      },
    },
    // A channel from before Personal/Team, so its responders still come from grants.
    commsEndpoint: { findMany: async () => [{ id, audience: null }] },
    commsEndpointGrant: { groupBy: async () => [{ userId: id, _count: { endpointId: 1 } }] },
  } as unknown as PrismaClient
  const directory = { listCurrent: async (input: { identity: unknown; externalTeamId: string }) => {
    assert.deepEqual(input.identity, identity)
    assert.equal(input.externalTeamId, 'team')
    rosterReads++
    return [{ uoaSub: 'person', orgRole: 'member', displayName: null }] as TeamMemberRecord[]
  } } as unknown as UoaIdentityDirectory
  assert.deepEqual(await eligibleCommsAssignees(prisma, actor, [id], directory), [{ id, displayName: null }])
  assert.deepEqual(await eligibleCommsResponders(prisma, actor, [id], [id], directory), [{ id, displayName: null }])
  assert.deepEqual(await eligibleCommsAssignees(prisma, actor, ['another-team'], directory), [])
  assert.equal(rosterReads, 2)
  await assert.rejects(eligibleCommsAssignees(prisma, actor, [id]), /directory is unavailable/)
})
