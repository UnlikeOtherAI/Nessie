import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { nameConversationFromMessage } from '../src/conversation-title.js'

const OWNER = '00000000-0000-4000-8000-000000000001'
const ORG = '00000000-0000-4000-8000-000000000002'
const AGENT = '00000000-0000-4000-8000-000000000003'
const THREAD = '00000000-0000-4000-8000-000000000004'
const MESSAGE = '00000000-0000-4000-8000-000000000005'

for (const builtin of [
  { agentKind: 'personal_assistant', systemSlug: null },
  { agentKind: 'shared', systemSlug: 'agent-designer' },
]) {
  test(`first ${builtin.agentKind} send captures private omission without UOA session`, async () => {
    let currentProvider = 'executor/chatgpt'
    const queued: { sourceAtSend: string; requestingUserId: string; origin?: unknown }[] = []
    const locks: string[] = []
    const tx = {
      $queryRaw: async (strings: TemplateStringsArray) => { locks.push(strings.join('?')); return [] },
      $executeRaw: async (query: { values: unknown[] }) => {
        for (const value of query.values) {
          if (typeof value === 'string' && value.startsWith('{')) queued.push(JSON.parse(value))
        }
        return 1
      },
      thread: { updateMany: async () => ({ count: 1 }) },
      agent: { findFirst: async () => ({ ...builtin, systemManaged: true,
        provider: null, localInferenceBindingId: null }) },
      modelSubscriptionAgentGrant: { findUnique: async (query: { where: unknown }) => {
        assert.deepEqual(query.where, { organizationId_agentId_scopeUserId: {
          organizationId: ORG, agentId: AGENT, scopeUserId: OWNER,
        } })
        return { provider: currentProvider, localInferenceBindingId: null }
      } },
    } as unknown as Prisma.TransactionClient
    await nameConversationFromMessage(tx, { content: 'Private first message', messageId: MESSAGE,
      organizationId: ORG, requestingUserId: OWNER, thread: { agentId: AGENT, title: null }, threadId: THREAD })
    currentProvider = 'deployment'
    assert.equal(queued.length, 1)
    assert.equal(queued[0]?.sourceAtSend, 'omit')
    assert.equal(queued[0]?.requestingUserId, OWNER)
    assert.equal(queued[0]?.origin, undefined)
    assert.equal(locks.length, 2)
    assert.ok(locks.every(sql => sql.includes('FOR SHARE')))
  })
}

test('unresolved stable sender queues unknown omission without model-source reads', async () => {
  const queued: { sourceAtSend: string }[] = []
  const tx = {
    thread: { updateMany: async () => ({ count: 1 }) },
    $queryRaw: async () => { throw new Error('Unknown sender cannot inspect private grants') },
    $executeRaw: async (query: { values: unknown[] }) => {
      for (const value of query.values) {
        if (typeof value === 'string' && value.startsWith('{')) queued.push(JSON.parse(value))
      }
      return 1
    },
  } as unknown as Prisma.TransactionClient
  await nameConversationFromMessage(tx, { content: 'Private first message', messageId: MESSAGE,
    organizationId: ORG, thread: { agentId: AGENT, title: null }, threadId: THREAD })
  assert.equal(queued[0]?.sourceAtSend, 'unknown')
})
