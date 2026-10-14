import assert from 'node:assert/strict'
import test from 'node:test'
import {
  runAgentDeepWaterAccessSetTool, runAgentToolAccessInspectTool, runAgentToolAccessSetTool,
} from '../src/run/pa-tools/agent-access.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

const organizationId = '10000000-0000-4000-8000-000000000001'
const teamId = '10000000-0000-4000-8000-000000000002'
const agentId = '10000000-0000-4000-8000-000000000003'
const userId = '10000000-0000-4000-8000-000000000004'

test('protected-access tools refuse a bound stale owner without the original human proof', async () => {
  let localReads = 0
  const context = {
    channel: { organizationId, owningTeamId: teamId },
    actorContext: { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
      tenant: { organizationId, teamId }, actionContext: { effectiveUserId: userId } },
    prisma: {
      organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
      organizationMember: { findUnique: async () => { localReads += 1; return { role: 'owner' } } },
    },
  } as unknown as BuiltinToolRuntimeContext
  for (const operation of [
    () => runAgentToolAccessInspectTool(context, { agentId }),
    () => runAgentToolAccessSetTool(context, { agentId, enabled: true, toolRegistryEntryId: agentId }),
    () => runAgentDeepWaterAccessSetTool(context, { agentId, teamId, enabled: true }),
  ]) await assert.rejects(operation(), /current organisation or team access does not allow this action/)
  assert.equal(localReads, 0, 'the durable local owner projection cannot authorize a bound human')
  context.actorContext.actor = { actorType: 'agent', actorId: agentId, roles: [] } as typeof context.actorContext.actor
  delete context.actorContext.actionContext.effectiveUserId
  await assert.rejects(runAgentToolAccessInspectTool(context, { agentId }), /requires a user actor context/)
})
