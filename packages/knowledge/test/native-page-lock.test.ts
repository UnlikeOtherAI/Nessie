import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { lockNativePage } from '../src/native-page-lock.js'

test('published-body grant writes lock source policy before the page; read pins retain SHARE serialization', async () => {
  const ownerId = '00000000-0000-4000-8000-000000000001'
  const pageId = '00000000-0000-4000-8000-000000000002'
  const orgId = '00000000-0000-4000-8000-000000000003'
  const order: string[] = []
  const tx = {
    $executeRaw: async (query: Prisma.Sql) => {
      assert.deepEqual(query.values, [`${ownerId}:tool_policy`])
      order.push('policy')
    },
    $queryRaw: async (query: Prisma.Sql) => {
      if (query.sql.includes('SELECT DISTINCT')) {
        order.push('owner')
        return [{ id: ownerId }]
      }
      assert.deepEqual(query.values, [pageId, orgId])
      order.push(query.sql.includes('FOR NO KEY UPDATE') ? 'write-page' : 'share-page')
      return [{ id: pageId }]
    },
  } as unknown as Prisma.TransactionClient
  await lockNativePage(tx, orgId, pageId)
  assert.deepEqual(order, ['owner', 'policy', 'write-page', 'owner'])
  order.length = 0
  await lockNativePage(tx, orgId, pageId, 'share')
  assert.deepEqual(order, ['share-page'], 'a multi-page source reader never waits on policy after prior page pins')
})
