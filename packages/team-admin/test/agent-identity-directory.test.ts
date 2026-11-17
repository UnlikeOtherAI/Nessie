import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { listAgentIdentities } from '../src/agent-identity-directory.js'
import { buildAgentEntitlementWhere } from '../src/agent-list.js'

const id = '11111111-1111-4111-8111-111111111111'

test('identity directory uses catalogue entitlement and never selects instructions, tools or model', async () => {
  let reads = 0
  const scope = { organizationId: id, teamId: id, userId: id, includeUnbound: false,
    includeSystemManaged: true }
  const prisma = {
    organization: { findUnique: async () => { reads += 1; return { externalOrgId: null } } },
    agent: { findMany: async (query: { where: unknown; select: Record<string, unknown> }) => {
      reads += 1
      assert.deepEqual(query.where, buildAgentEntitlementWhere(scope))
      for (const secret of ['systemPrompt', 'speakingStyle', 'toolPolicy', 'model', 'modelSubscriptionId']) {
        assert.equal(query.select[secret], undefined, `${secret} must not be read`)
      }
      return [{ id, name: 'Helper', role: 'Assistant', agentKind: 'shared', systemManaged: false,
        systemSlug: null, visibility: 'team', ownerUserId: null, avatarAttachmentId: null,
        avatarBackgroundColor: null, provider: null, localInferenceBindingId: null,
        bindings: [{ channelId: id }] }]
    } },
  } as unknown as PrismaClient
  const rows = await listAgentIdentities(prisma, scope)
  assert.equal(reads, 2)
  assert.equal(rows.length, 1)
  assert.equal(rows[0]?.name, 'Helper')
  assert.deepEqual(rows[0]?.channelIds, [id])
  assert.equal(rows[0]?.retired, false)
  assert.equal(rows[0]?.homeChannelId, undefined, 'a shared-room binding is not a home DM')
  assert.equal(rows[0]?.provider, undefined)
})
