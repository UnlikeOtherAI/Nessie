import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { teamPersonNames } from '../src/services/team-person-names.js'

const identity = { organizationId: 'org', subject: 'viewer', teamId: 'team', tokenVersion: 1 }
const prisma = {} as PrismaClient

test('ticket attribution uses only the selected live team roster, excluding former and cross-team people', async () => {
  let scope: unknown
  const read = teamPersonNames(prisma, { organizationId: 'local', teamId: 'selected-team',
    userId: 'viewer', uoaIdentity: identity }, async (_prisma, input) => {
    scope = input
    return [
      { userId: 'owner', displayName: 'Canonical person', email: null, avatarImageUrl: null, orgRole: null, teamRole: null },
    ]
  })
  const names = await read(['owner', 'former', 'other-team'])
  assert.deepEqual([...names], [['owner', 'Canonical person']])
  assert.deepEqual(scope, { organizationId: 'local', teamId: 'selected-team', userId: 'viewer', uoaIdentity: identity })
})

test('a missing selected-team roster fails closed instead of serving copied names', async () => {
  const offline = teamPersonNames(prisma, { organizationId: 'local', teamId: 'selected-team',
    userId: 'viewer', uoaIdentity: identity }, async () => { throw new Error('provider offline') })
  await assert.rejects(offline(['owner', 'former']), /provider offline/)
})
