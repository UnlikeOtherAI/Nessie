import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import {
  runAgentToolAccessInspectTool,
  runAgentToolAccessSetTool,
  runAgentToolCatalogTool,
} from '../../src/run/pa-tools/agent-config.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { seedDeepCrmTeam, type DeepCrmSeed } from './deepcrm-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * Wave 2B verification case 32 (docs/plans/2026-09-28-deepcrm-agent-tools/grants-and-picker.md
 * → "The Designer's verbs"): `agent_tool_access_set` grants a whole DeepCRM
 * group in one all-or-nothing call, a standard row in it is refused by name,
 * and the inspect and catalogue verbs read DeepCRM by team and group.
 */

const contextFor = async (prisma: PrismaClient, seed: DeepCrmSeed, userId: string): Promise<BuiltinToolRuntimeContext> => {
  const known = [seed.personId, seed.adminId, seed.ownerId].includes(userId)
  const actorContext = AuthorizedActionContextSchema.parse({
    actionContext: { requestId: randomUUID(), ...(known ? { uoaIdentity: seed.authority.identity(userId) } : {}) },
    actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
  })
  const admitted = known ? await seed.authority.prepare(actorContext) : null
  return {
    actorContext: admitted ?? actorContext,
    agentId: seed.agentId,
    agentKind: 'personal_assistant',
    channel: { id: seed.channelId, organizationId: seed.organizationId },
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: { id: seed.runId, interactive: true, messageId: randomUUID(), threadId: seed.threadId },
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
}

const refusal = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected a refusal')
}

runDatabaseTest('the Designer grants a DeepCRM group in one call and reads DeepCRM by team and group', async () => {
  const seed = await seedDeepCrmTeam()
  let passed = false
  let outsiderId: string | null = null
  try {
    const { prisma } = seed
    const owner = await contextFor(prisma, seed, seed.ownerId)
    const rows = await prisma.toolRegistryEntry.findMany({
      where: { mcpInstanceId: seed.instanceId }, select: { id: true, label: true },
    })
    const id = (label: string) => rows.find((row) => row.label === label)!.id

    // A standard row in the batch refuses the whole batch, naming the row.
    const mixed = await refusal(runAgentToolAccessSetTool(owner, {
      agentId: seed.agentId, enabled: true,
      toolRegistryEntryIds: [id('crm_record_delete'), id('crm_record_get')],
    }))
    assert.match(mixed, /^TOOL_EXPLICIT_POLICY_NOT_SUPPORTED: /)
    assert.match(mixed, new RegExp(`toolRegistryEntryId=${id('crm_record_get')}`))
    assert.equal(await prisma.toolGrant.count({ where: { agentId: seed.agentId, state: 'allowed' } }), 0)

    const granted = await runAgentToolAccessSetTool(owner, {
      agentId: seed.agentId, enabled: true,
      toolRegistryEntryIds: [id('crm_record_delete'), id('crm_merge_records')],
    })
    assert.match(granted.outputPreview, /Granted protected tool access for Sales Assistant \(2 tools\)\./)
    const grants = await prisma.toolGrant.findMany({ where: { agentId: seed.agentId, state: 'allowed' } })
    assert.deepEqual(grants.map((grant) => grant.toolId).sort(), [id('crm_merge_records'), id('crm_record_delete')].sort())

    assert.match(await refusal(runAgentToolAccessSetTool(owner, {
      agentId: seed.agentId, enabled: true, toolRegistryEntryId: id('crm_record_delete'),
      toolRegistryEntryIds: [id('crm_merge_records')],
    })), /exactly one of toolRegistryEntryId or toolRegistryEntryIds/)

    const inspected = (await runAgentToolAccessInspectTool(owner, { agentId: seed.agentId })).outputPreview
    assert.match(inspected, /DeepCRM · a team · Schema\n- crm_attribute_archive \| registryId=[0-9a-f-]+ \| explicit \| not granted/)
    assert.match(inspected, /DeepCRM · a team · Records\n- crm_record_delete \| registryId=[0-9a-f-]+ \| explicit \| granted\n- crm_record_get \| registryId=[0-9a-f-]+ \| standard \| on/)
    assert.ok(inspected.indexOf('DeepCRM · a team · Schema') < inspected.indexOf('DeepCRM · a team · Records'),
      'groups in DeepCRM\'s order')

    const catalogue = (await runAgentToolCatalogTool(owner, { query: 'crm_' })).outputPreview
    assert.match(catalogue, /DeepCRM · a team · Records \(2 tools\) \| 1 standard: on by default, set false by registry id to disable \| 1 explicit: off until an organisation owner grants them/)
    assert.doesNotMatch(catalogue, /- crm_record_get \| key=/, 'DeepCRM rows are read by group, never one by one')

    // A member who cannot see the team's connector cannot grant it, as for any connector.
    const outsider = await prisma.user.create({ data: { displayName: 'Outsider', email: `outsider-${randomUUID()}@example.test` } })
    outsiderId = outsider.id
    await prisma.organizationMember.create({ data: { organizationId: seed.organizationId, userId: outsider.id, role: 'owner' } })
    try {
      const refused = await refusal(runAgentToolAccessSetTool(await contextFor(prisma, seed, outsider.id), {
        agentId: seed.agentId, enabled: true, toolRegistryEntryIds: [id('crm_record_delete')],
      }))
      assert.equal(refused, 'This work needs its original author to sign in and authorize it again.')
      passed = true
    } finally {
      if (passed) {
        await prisma.organizationMember.deleteMany({ where: { userId: outsider.id } })
        await prisma.user.delete({ where: { id: outsider.id } })
      }
    }
  } finally {
    if (passed) await seed.cleanup()
    else {
      console.error('Retained failing DeepCRM Designer fixture', {
        organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId,
        channelId: seed.channelId, threadId: seed.threadId, agentId: seed.agentId,
        instanceId: seed.instanceId, runId: seed.runId, ownerId: seed.ownerId, outsiderId,
      })
      await seed.prisma.$disconnect()
    }
  }
})
