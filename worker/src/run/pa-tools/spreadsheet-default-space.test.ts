import assert from 'node:assert/strict'
import test from 'node:test'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { defaultSpreadsheetSpaceId } from './spreadsheet-access.js'

const contextFor = (dmKey: string, systemChannelType = 'system_agent'): BuiltinToolRuntimeContext => ({
  agentKind: 'shared',
  actorContext: {
    actor: { actorType: 'user', actorId: 'requester' },
    actionContext: { effectiveUserId: 'requester' },
    tenant: { teamId: 'team' },
  },
  channel: { organizationId: 'org', owningTeamId: 'team' },
  runContext: {
    agent: { agentKind: 'shared', systemSlug: 'cfo' },
    channel: { dmKey, systemChannelType },
  },
  // Any access to persistence means the surface guard failed.
  prisma: new Proxy({}, { get: () => { throw new Error('Unexpected database read') } }),
}) as unknown as BuiltinToolRuntimeContext

test('shared rooms require an explicit spreadsheet destination', async () => {
  await assert.rejects(defaultSpreadsheetSpaceId(contextFor('', 'ordinary')), /spaceId is required/)
})

test('another person or team cannot default to a private home', async () => {
  for (const key of ['gagent:cfo:org:another:team', 'gagent:cfo:org:requester:another']) {
    await assert.rejects(defaultSpreadsheetSpaceId(contextFor(key)), /spaceId is required/)
  }
})
