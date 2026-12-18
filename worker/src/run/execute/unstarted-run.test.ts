import assert from 'node:assert/strict'
import test from 'node:test'

import { terminalizeUnstartedRun } from './unstarted-run.js'
import type { ExecutionDependencies, RunContext } from './types.js'

test('a run that cannot start runs the handoff failure guard before terminal writes', async () => {
  const calls: string[] = []
  const guardError = new Error('handoff failure could not be recorded')
  const deps = {
    prisma: {
      $transaction: async (work: (tx: unknown) => Promise<void>) =>
        work({ $queryRaw: async () => [{ stopped: false }] }),
      message: {
        create: async () => {
          calls.push('message.create')
          return { content: 'not started', id: 'message-1', role: 'assistant' }
        },
      },
    },
  } as unknown as ExecutionDependencies
  const context = {
    agent: { id: 'agent-1' },
    run: { id: 'run-1', threadId: 'thread-1' },
    task: { id: 'task-1' },
  } as unknown as RunContext

  await assert.rejects(
    terminalizeUnstartedRun(deps, {} as never, context, 'no model is available', {
      beforeTerminalization: async () => {
        calls.push('handoff.failure')
        throw guardError
      },
    }),
    (error) => error === guardError,
  )

  assert.deepEqual(calls, ['handoff.failure'])
})
