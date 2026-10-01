import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { publishAgentTodoUpdated } from '@nessie/team-admin'

test('private realtime invalidation never targets an organization, agent or channel audience', async () => {
  const organizationId = randomUUID()
  const principalUserId = randomUUID()
  const messages: unknown[] = []
  const transport = {
    publishWs: async (...args: unknown[]) => { messages.push(args) },
  } as unknown as Parameters<typeof publishAgentTodoUpdated>[0]
  await publishAgentTodoUpdated(transport, {
    organizationId, principalUserId, agentId: randomUUID(), channelId: randomUUID(), todoId: randomUUID(),
  })
  assert.deepEqual((messages[0] as unknown[])[0], [{ kind: 'user', organizationId, userId: principalUserId }])
})
