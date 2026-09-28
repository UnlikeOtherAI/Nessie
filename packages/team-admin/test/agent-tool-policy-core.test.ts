import assert from 'node:assert/strict'
import test from 'node:test'

import { assertGenericAgentToolPolicyInput, mergeGenericAgentToolPolicy,
  stripProtectedAgentToolPolicy } from '../src/agent-tool-policy-core.js'

const personalId = '11111111-1111-4111-8111-111111111111'
const sharedId = '22222222-2222-4222-8222-222222222222'
const rows = [
  { id: personalId, toolId: 'app:personal', metadata: { requiresExplicitGrant: true },
    scopeKey: 'mcp:org-1:user:user-1' },
  { id: sharedId, toolId: 'app:shared', metadata: { requiresExplicitGrant: true },
    scopeKey: 'mcp:org-1:team:team-1' },
]
const prisma = { toolRegistryEntry: { findMany: async (query: { where: { id: { in: string[] } } }) =>
  rows.filter((row) => query.where.id.in.includes(row.id)) } } as never

test('generic policy saves personal connector denials while protecting shared explicit grants', async () => {
  await assertGenericAgentToolPolicyInput(prisma, { [personalId]: false })
  await assert.rejects(assertGenericAgentToolPolicyInput(prisma, { [sharedId]: false }),
    /Explicit-grant tools are not tool-policy keys/)
  assert.deepEqual(await mergeGenericAgentToolPolicy(prisma,
    { [personalId]: true, [sharedId]: true }, { [personalId]: false }),
  { [personalId]: false, [sharedId]: true })
  assert.deepEqual(await stripProtectedAgentToolPolicy(prisma,
    { [personalId]: false, [sharedId]: true }), { [personalId]: false })
})
