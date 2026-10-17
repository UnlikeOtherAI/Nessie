import assert from 'node:assert/strict'
import test from 'node:test'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { requireOrganizationAdminMember, resolveActingMember } from './access.js'

test('assistant management mirrors live owner/admin membership, including demotion and deactivation', async () => {
  let membership: { role: string; deactivatedAt: Date | null } | null = { role: 'admin', deactivatedAt: null }
  const context = {
    actorContext: {
      actor: { actorType: 'agent', actorId: 'assistant', roles: ['owner'] },
      tenant: { organizationId: 'org-1', teamId: 'team-1' },
      actionContext: { effectiveUserId: 'person-1' },
    },
    channel: { organizationId: 'org-1', owningTeamId: 'team-1' },
    prisma: {
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      organizationMember: {
        findFirst: async () => !membership || membership.deactivatedAt ? null : { id: 'member' },
        findUnique: async () => membership,
      },
    },
  } as unknown as BuiltinToolRuntimeContext
  for (const role of ['owner', 'admin', 'member', 'viewer']) {
    membership = { role, deactivatedAt: null }
    const member = await resolveActingMember(context, { uoaConfigured: false })
    assert.deepEqual(member.actorContext.actor.roles, [role])
    assert.equal(member.actorContext.actor.actorId, 'person-1')
    if (role === 'owner' || role === 'admin') {
      assert.doesNotThrow(() => requireOrganizationAdminMember(member, 'manage shared keys'))
    } else {
      assert.throws(() => requireOrganizationAdminMember(member, 'manage shared keys'), /owner or admin/)
    }
  }
  membership = { role: 'admin', deactivatedAt: new Date() }
  await assert.rejects(resolveActingMember(context, { uoaConfigured: false }), /current organisation or team access/)
  membership = null
  await assert.rejects(resolveActingMember(context, { uoaConfigured: false }), /current organisation or team access/)
})
