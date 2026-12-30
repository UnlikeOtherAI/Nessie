import assert from 'node:assert/strict'
import test from 'node:test'
import { BUILTIN_TOOL_DEFINITIONS, HISTORY_LOOKUP_TOOL_ID, type ProviderMessage } from '@nessie/runtime'
import { GoalBudgetError, type TicketPublicationReceipt } from '@nessie/team-admin'
import { createBuiltinToolExecutor } from './builtin-runtime-context.js'
import { createInlineWorkerExecutor } from './inline-workers.js'

for (const name of ['delegate', HISTORY_LOOKUP_TOOL_ID]) {
  test(`${name} adapter preserves scoped evidence and builtin cancellation/deadline`, async () => {
    const parent = new AbortController()
    const bounded = new AbortController()
    const expiresBy = new Date(Date.now() + 30_000)
    const receipt = { runId: 'root', contextKey: 'inline:fixture', refs: ['original'], count: 1 }
    const operation = name === 'delegate' ? 'web_search' : 'message_history'
    const ticketPublicationReceipt: TicketPublicationReceipt = {
      approvalId: 'approval', proof: 'fixture', organizationId: 'org', teamId: 'team', agentId: 'agent',
      runId: 'run', threadId: 'thread', ticketWorkId: 'work', taskId: 'task', basisHash: 'basis',
    }
    const dispatched: Array<{ args: Record<string, unknown>; receipt?: TicketPublicationReceipt }> = []
    let turn = 0
    let executions = 0
    let workerInvocations: Array<{ invocationId: string }> = []
    const input = {
      agent: { agentKind: 'shared', visibility: 'private' },
      conversation: { type: 'dm', visibility: 'private' },
      channelId: 'channel', definitions: BUILTIN_TOOL_DEFINITIONS,
      selectedOperationIds: null, invocationSink: [],
      authorize: () => async () => ({
        decision: 'allow', executionArgs: { query: 'Authorized' }, toolActorContext: {}, ticketPublicationReceipt,
      }),
      mcpToolset: { entries: [], descriptors: [], dispatch: async () => { throw new Error('Unexpected MCP') } },
      createWorkerContext: async (key: string) => {
        assert.equal(key, 'outer')
        workerInvocations = []
        return {
          controller: { prepare: async (messages: ProviderMessage[]) => messages,
            maintain: async (messages: ProviderMessage[]) => messages },
          resume: null, invocationSink: workerInvocations, onCheckpoint: async () => undefined,
          admitProviderContext: async (messages: ProviderMessage[]) => messages,
          retainResult: async (_id: string, result: unknown) => result,
          evidenceReceipt: async () => receipt,
          toolDescriptor: { toolName: 'context_view', description: 'Evidence', inputSchema: { type: 'object' } },
        }
      },
      wrapToolCall: async (_tool: string, _args: unknown,
        work: (signal: AbortSignal, expiresBy: Date) => Promise<unknown>) => work(bounded.signal, expiresBy),
      builtin: { execute: async (_tool: string, args: Record<string, unknown>, _actor: unknown, _id: string,
        options: { signal: AbortSignal; expiresBy: Date; ticketPublicationReceipt?: TicketPublicationReceipt }) => {
          dispatched.push({ args, receipt: options.ticketPublicationReceipt })
          executions += 1
          assert.equal(options.expiresBy, expiresBy)
          assert.equal(options.signal.aborted, false)
          bounded.abort()
          assert.equal(options.signal.aborted, true)
          return { inputSummary: '', output: 'Persisted original.', success: true }
        } },
      inference: { runWorker: async (messages: ProviderMessage[]) => {
        const guidance = messages.filter(message => message.role === 'system').map(message => message.content).join('\n')
        assert.match(guidance, /Nessie basics:/)
        assert.match(guidance, /agent=private \(owner-only\)/)
        assert.match(guidance, /conversation=private DM/)
        if (name === HISTORY_LOOKUP_TOOL_ID) {
          assert.match(guidance, /projects=no; channels=partial; docs=no/)
          assert.match(guidance, /apps use=no, setup=no/)
        }
        turn += 1
        return { provider: 'openai', model: 'exact-parent', requestId: 'request', invocations: [],
          outputText: turn > 2 ? 'Finished.' : '', toolCalls: turn > 2 ? [] : [{
            toolCallId: `inner-${turn}`, toolName: turn === 1 ? 'tool_catalog' : operation,
            arguments: turn === 1 ? { action: 'load', operationIds: [operation] } : {},
          }] }
      } },
    } as unknown as Parameters<typeof createInlineWorkerExecutor>[0]
    const execute = createInlineWorkerExecutor(input)
    const result = await execute(name, { task: 'Read evidence.', question: 'What happened?' }, parent.signal, 'outer')
    assert.deepEqual(result?.workerEvidence, receipt)
    assert.deepEqual(dispatched, [{ args: { query: 'Authorized' },
      receipt: name === 'delegate' ? ticketPublicationReceipt : undefined }])
    assert.equal(executions, 1)
    for (const code of ['GOAL_CHILD_CAPACITY', 'GOAL_CAPACITY_HELD']) {
      input.inference.runWorker = async () => {
        workerInvocations.push({ invocationId: code })
        throw new GoalBudgetError(code, 'Known before provider dispatch')
      }
      const denied = await execute(name, { task: 'Read evidence.', question: 'What happened?' }, parent.signal,
        'outer')
      assert.equal(denied?.success, false)
      assert.match(denied?.output ?? '', /helper/i)
      assert.equal(executions, 1, 'a rejected inference admission cannot dispatch nested tools')
    }
    assert.deepEqual(input.invocationSink.map(row => row.invocationId), ['GOAL_CHILD_CAPACITY', 'GOAL_CAPACITY_HELD'])
    input.inference.runWorker = async () => {
      throw new GoalBudgetError('GOAL_NOT_ACTIVE', 'Goal spending is suspended')
    }
    await assert.rejects(execute(name, { task: 'Read evidence.', question: 'What happened?' }, parent.signal,
      'outer'), { code: 'GOAL_NOT_ACTIVE' })
    assert.equal(executions, 1, 'a stopped or paused goal cannot dispatch another nested tool')
    parent.abort()
    await assert.rejects(execute(name, { task: 'Stopped.', question: 'Stopped?' }, parent.signal, 'outer'))
    assert.equal(executions, 1)
  })
}


test('the canonical builtin executor refuses aborted dispatch before constructing runtime authority', () => {
  const cancelled = new AbortController()
  cancelled.abort()
  const builtin = createBuiltinToolExecutor({ deps: {} } as Parameters<typeof createBuiltinToolExecutor>[0])
  assert.throws(() => builtin.execute('web_search', {}, {} as never, 'cancelled', { signal: cancelled.signal }),
    /abort/i)
  assert.throws(() => builtin.executeAuthorized('web_search', {}, 'cancelled', {
    decision: 'allow', executionArgs: {}, toolActorContext: {} as never,
  }, { signal: cancelled.signal, expiresBy: new Date() }), /abort/i)
})
