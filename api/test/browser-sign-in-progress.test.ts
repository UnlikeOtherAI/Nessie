import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { browserSignInProgress } from '../src/services/browser-sign-in-progress.js'

const input = { agentBrowserId: 'store', agentId: 'agent', userId: 'person', createdAt: new Date() }

test('resumed browser stays open until hand-back; another agent cannot block the card', async () => {
  let queried: unknown
  const prisma = {
    agentBrowserLogin: { count: async () => 1 },
    cloudBrowserSession: { count: async (query: unknown) => { queried = query; return 1 } },
  } as unknown as PrismaClient
  assert.equal(await browserSignInProgress(prisma, input), 'open')
  const where = (queried as { where: Record<string, unknown> }).where
  assert.deepEqual(where.OR, [{ agentId: null }, { agentId: 'agent', runId: null }])
  assert.equal(where.requestedByUserId, 'person')
  assert.deepEqual(where.browser, { agentBrowserId: 'store' })
})

test('sign-in proof is newer than the card; closed browser allows Done', async () => {
  let signedIn = 0
  const prisma = {
    agentBrowserLogin: { count: async (query: { where: { lastSignedInAt: unknown } }) => {
      assert.deepEqual(query.where.lastSignedInAt, { gte: input.createdAt })
      return signedIn
    } },
    cloudBrowserSession: { count: async () => 0 },
  } as unknown as PrismaClient
  assert.equal(await browserSignInProgress(prisma, input), 'waiting')
  signedIn = 1
  assert.equal(await browserSignInProgress(prisma, input), 'signed_in')
})
