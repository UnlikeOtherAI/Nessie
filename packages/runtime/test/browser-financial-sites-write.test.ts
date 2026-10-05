import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { writeScopedSetting } from '../src/scoped-settings.js'
import { BROWSER_FINANCIAL_BLOCKED_SITES_KEY } from '../src/browser-financial-sites.js'

test('generic setting writer enforces permanent blocked-site entries under the target lock', async () => {
  let stored: unknown = ['bank.example']
  let writes = 0
  const tx = {
    $executeRaw: async () => 0,
    scopedSetting: {
      findMany: async () => [{ key: BROWSER_FINANCIAL_BLOCKED_SITES_KEY,
        scope: 'organization', value: stored, locked: false }],
      findFirst: async () => ({ id: 'existing' }),
      update: async (input: { data: { value: unknown } }) => { writes += 1; stored = input.data.value },
    },
  }
  const prisma = {
    $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as PrismaClient
  const input = { key: BROWSER_FINANCIAL_BLOCKED_SITES_KEY, locked: false, organizationId: 'org',
    scope: 'organization' as const, updatedByUserId: 'admin' }
  for (const value of [null, [], ['tax.example']]) {
    await assert.rejects(writeScopedSetting(prisma, { ...input, value }), /cannot be removed/)
  }
  assert.equal(writes, 0)
  await writeScopedSetting(prisma, { ...input, value: ['bank.example', 'tax.example'] })
  assert.deepEqual(stored, ['bank.example', 'tax.example'])
  assert.equal(writes, 1)
})
