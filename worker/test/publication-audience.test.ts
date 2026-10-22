import assert from 'node:assert/strict'
import test from 'node:test'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import { readPublicationTeamAudience } from '../src/run/pa-tools/publication-audience.js'

const id = '00000000-0000-4000-8000-000000000001'
test('bound publication cannot use copied local owner roles or another author proof', async () => {
  let localReads = 0
  const context = { actorContext: { actor: { actorType: 'user', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'publication-test',
      uoaIdentity: { subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 1,
        assuranceCredentialId: id } } }, prisma: {
    organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    organizationMember: { findMany: async () => { localReads++; return [{ userId: id, role: 'owner' }] } },
  } } as unknown as BuiltinToolRuntimeContext
  await assert.rejects(readPublicationTeamAudience(context, id, id), /original author/)
  await assert.rejects(readPublicationTeamAudience(context, id, 'another-team'), /original author/)
  assert.equal(localReads, 0)
})

test('local publication audience includes only active people of the selected team', async () => {
  const context = { prisma: { organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findMany: async (query: { where: unknown }) => {
      assert.deepEqual(query.where, { organizationId: id, deactivatedAt: null,
        user: { uoaSub: null, teamMembers: { some: { teamId: id } } } })
      return [{ userId: id, role: 'member' }]
    } },
  } } as unknown as BuiltinToolRuntimeContext
  assert.deepEqual(await readPublicationTeamAudience(context, id, id),
    [{ userId: id, role: 'member', uoaMembershipVerified: false }])
})
