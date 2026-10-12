import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { getGoogleCapability, type AuthorizedActionContext } from '@nessie/schemas'
import { hasNativeAppReach } from './native-app-reach.js'
import { makeContext } from './prompt.fixture.js'

const actorContext = { actor: { actorType: 'user', actorId: 'person' },
  tenant: { organizationId: 'o', teamId: 'selected-team' }, actionContext: {} } as AuthorizedActionContext
const context = { ...makeContext('Private helper'), channel: {
  ...makeContext('Private helper').channel, owningTeamId: 'selected-team',
} }

test('native app use requires a live account, every scope and an unblocked capability in the selected team', async () => {
  let rows: Array<Record<string, unknown>> = []
  const queries: Array<Record<string, unknown>> = []
  const prisma = { commsConnection: { findMany: async (query: { where: Record<string, unknown> }) => {
    queries.push(query.where)
    return rows
  } } } as unknown as PrismaClient
  const input = { actorContext, context, catalog: { hasOperation: (name: string) => name === 'gmail_search' } }
  assert.equal(await hasNativeAppReach(prisma, input), false)
  const account = { id: 'connection', status: 'active', disabledCapabilities: [],
    grantedScopes: getGoogleCapability('gmail.read').scopes }
  rows = [account]
  assert.equal(await hasNativeAppReach(prisma, input), true)
  rows = [{ ...account, disabledCapabilities: ['gmail.read'] }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ ...account, grantedScopes: [] }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ ...account, status: 'needs_reauthorization' }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [account, { ...account, id: 'second' }]
  assert.equal(await hasNativeAppReach(prisma, input), true, 'multiple allowed accounts are partial access')
  assert.ok(queries.every(query => query['teamId'] === 'selected-team' && query['ownerUserId'] === 'person'))
  assert.equal(await hasNativeAppReach(prisma, { ...input, catalog: { hasOperation: () => false } }), false)
  assert.equal(queries.length, 6, 'a narrowed helper does not inspect the parent’s accounts')
})

test('mailbox reach stays inside the selected team and the effective owner', async () => {
  let rows: Array<Record<string, unknown>> = []
  const prisma = { mailboxConnection: { findMany: async () => rows } } as unknown as PrismaClient
  const input = { actorContext, context, catalog: { hasOperation: (name: string) => name === 'mailbox_search' } }
  rows = [{ id: 'mailbox', teamId: 'other-team', ownerUserId: null }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ id: 'mailbox', teamId: 'selected-team', ownerUserId: 'someone-else' }]
  assert.equal(await hasNativeAppReach(prisma, input), false)
  rows = [{ id: 'mailbox', teamId: 'selected-team', ownerUserId: 'person' }]
  assert.equal(await hasNativeAppReach(prisma, input), true)
})
