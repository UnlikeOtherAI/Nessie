import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import { organizationPersonNames, preloadPersonNames } from '../src/services/organization-person-names.js'

const identity = { organizationId: 'org', subject: 'viewer', teamId: 'team', tokenVersion: 1 }
const prisma = {} as PrismaClient
const input = { organizationId: 'local', teamId: 'local-team', uoaIdentity: identity }

test('ticket attribution passes exact selected scope to its app reader and retains unavailable identities as null', async () => {
  const displays: LivePersonDisplayResolver = { invalidateOrganization() {}, resolve: async (client, scope) => {
    assert.equal(client, prisma)
    assert.deepEqual(scope, { organizationId: 'local', teamId: 'local-team', identity,
      userIds: ['owner', 'former'] })
    return [{ userId: 'owner', subject: 'subject', displayName: 'Canonical person', email: null,
      avatarUrl: null, lifecycle: 'ACTIVE' }, { userId: 'former', subject: 'removed', displayName: null,
      email: null, avatarUrl: null, lifecycle: null }]
  } }
  const names = await organizationPersonNames(prisma, input, displays)(['owner', 'former'])
  assert.deepEqual([...names], [['owner', 'Canonical person'], ['former', null]])
})

test('a missing reader or authority outage never substitutes copied person fields', async () => {
  await assert.rejects(organizationPersonNames(prisma, input, undefined)(['owner']), /reader is unavailable/)
  const displays: LivePersonDisplayResolver = { invalidateOrganization() {}, resolve: async () => {
    throw new Error('provider offline')
  } }
  await assert.rejects(organizationPersonNames(prisma, input, displays)(['owner']), /provider offline/)
})

test('names read ahead of a board still leave room for the owner of a private agent on it', async () => {
  const asked: string[][] = []
  const read = async (userIds: readonly string[]) => {
    asked.push([...userIds])
    return new Map(userIds.map((id) => [id, id === 'former' ? null : `Name of ${id}`]))
  }
  const names = await preloadPersonNames(read, ['assignee', 'former', 'assignee'])
  assert.deepEqual(asked, [['assignee', 'former']])

  assert.equal((await names(['assignee', 'former'])).get('former'), null)
  assert.equal(asked.length, 1, 'somebody already read is not read again, found or not')

  assert.equal((await names(['agent-owner', 'assignee'])).get('agent-owner'), 'Name of agent-owner')
  assert.deepEqual(asked[1], ['agent-owner'])
})
