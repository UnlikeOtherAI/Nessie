import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { agentTeamLabels } from '../src/services/mcp-agent/team-labels.js'

test('bound names come from the live directory, local names remain local, and foreign bindings disappear', async () => {
  const prisma = { team: { findMany: async () => [
    { id: 'a', name: null, externalOrgId: 'org', externalTeamId: 'external-a',
      project: { organization: { externalOrgId: 'org' } } },
    { id: 'b', name: 'Stale mirror', externalOrgId: 'org', externalTeamId: 'external-b',
      project: { organization: { externalOrgId: 'org' } } },
    { id: 'local', name: 'Local team', externalOrgId: null, externalTeamId: null,
      project: { organization: { externalOrgId: null } } },
  ] } } as unknown as PrismaClient
  let name = 'First name'
  const lookup = async (ids: readonly string[]) => {
    assert.deepEqual(ids, ['external-a', 'external-b'])
    return new Map([
      ['external-a', { teamId: 'external-a', orgId: 'org', teamName: name, orgName: 'Org' }],
      ['external-b', { teamId: 'external-b', orgId: 'other', teamName: 'Foreign', orgName: 'Other' }],
    ])
  }
  assert.deepEqual(await agentTeamLabels(prisma, ['a', 'b', 'local'], lookup),
    new Map([['a', 'First name'], ['local', 'Local team']]))
  name = 'Renamed in UOA'
  assert.equal((await agentTeamLabels(prisma, ['a'], lookup)).get('a'), name)
  await assert.rejects(agentTeamLabels(prisma, ['a'], async () => { throw new Error('directory unavailable') }),
    /directory unavailable/)
})
