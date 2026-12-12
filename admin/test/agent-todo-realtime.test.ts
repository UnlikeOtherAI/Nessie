import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryObserver } from '@tanstack/react-query'

import { agentTodoKeys } from '../src/facades/agent-todos/keys.js'
import { invalidateAgentTodo, invalidateAgentTodosForRun } from '../src/facades/agent-todos/realtime.js'
import { progressTodo, todoAgentId, todoId } from './todo-progress-fixture.js'

for (const status of ['completed', 'failed', 'cancelled', 'waiting_input', 'waiting_approval'] as const) {
  for (const key of [agentTodoKeys.card(todoId), agentTodoKeys.instance(todoAgentId, todoId)]) {
    test(`${status} refetches ${key.join('/')} without deriving the checklist state`, async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const oldRead = Promise.withResolvers<ReturnType<typeof progressTodo>>()
      let reads = 0
      const current = progressTodo()
      const observer = new QueryObserver(client, { queryKey: key, queryFn: () => {
        reads += 1
        return reads === 1 ? oldRead.promise : Promise.resolve(current)
      } })
      const stop = observer.subscribe(() => {})
      try {
        assert.equal(reads, 1)
        await invalidateAgentTodosForRun(client, todoAgentId, status)
        oldRead.resolve(progressTodo(['completed', 'running', 'pending', 'pending', 'pending']))
        await new Promise<void>(resolve => setImmediate(resolve))
        assert.equal(reads, 2)
        assert.deepEqual(client.getQueryData(key), current)
        assert.equal(client.getQueryState(key)?.isInvalidated, false)
      } finally {
        oldRead.resolve(current)
        stop()
        client.clear()
      }
    })
  }
}

test('step events refresh the exact card and agent inventory, not unrelated to-do data', async () => {
  const client = new QueryClient()
  const keys = [agentTodoKeys.card(todoId), agentTodoKeys.instances(todoAgentId),
    agentTodoKeys.items(todoAgentId), agentTodoKeys.card('other'), agentTodoKeys.instances('other')]
  try {
    for (const key of keys) client.setQueryData(key, { cached: true })
    await invalidateAgentTodo(client, todoAgentId, todoId)
    assert.deepEqual(keys.map(key => client.getQueryState(key)?.isInvalidated), [true, true, true, false, false])
  } finally { client.clear() }
})

test('active run updates do not speculate about checklist ownership', async () => {
  const client = new QueryClient()
  try {
    const key = agentTodoKeys.card(todoId)
    client.setQueryData(key, progressTodo())
    for (const status of ['pending', 'running'] as const) {
      await invalidateAgentTodosForRun(client, todoAgentId, status)
      assert.equal(client.getQueryState(key)?.isInvalidated, false)
    }
  } finally { client.clear() }
})
