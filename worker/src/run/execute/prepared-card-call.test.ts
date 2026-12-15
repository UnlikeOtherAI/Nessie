import assert from 'node:assert/strict'
import test from 'node:test'

import { runCardPostTool } from '../pa-tools/cards.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import {
  claimPreparedCardCall,
  isClaimedPreparedCall,
  preparedLoopInput,
  providerSafeToolCallId,
  recordPreparedCardOutcome,
} from './prepared-card-call.js'

const CARD_ID = '0f6c1c50-4c1b-4d5e-9d40-2b7b5f7e8a01'
const AGENT_ID = '0f6c1c50-4c1b-4d5e-9d40-2b7b5f7e8a02'
const RUN_ID = '0f6c1c50-4c1b-4d5e-9d40-2b7b5f7e8a03'
const OTHER_RUN_ID = '0f6c1c50-4c1b-4d5e-9d40-2b7b5f7e8a04'
const ANSWER_ID = '0f6c1c50-4c1b-4d5e-9d40-2b7b5f7e8a05'

const book = { arguments: { day: 'friday', time: '14:00' }, tool: 'room_book' }

/** One card row, claimed the way Postgres would: only while `prepared_execution` is null. */
const APPROVED_RUN_ID = '0f6c1c50-4c1b-4d5e-9d40-2b7b5f7e8a06'

const cardStore = (overrides: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = {
    agentId: AGENT_ID, id: CARD_ID, preparedActions: { friday: book }, preparedExecution: null,
    resolvedActionKey: 'friday', responseMessageId: ANSWER_ID, status: 'resolved', ...overrides,
  }
  const prisma = {
    // The approval continuation resumes RUN_ID; every other run starts fresh.
    run: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ({ continuationOfRunId: where.id === APPROVED_RUN_ID ? RUN_ID : null }),
    },
    agentCard: {
      findUnique: async ({ where }: { where: { responseMessageId: string } }) =>
        where.responseMessageId === row.responseMessageId ? { ...row } : null,
      updateMany: async ({ data, where }: { data: { preparedExecution: unknown }; where: Record<string, unknown> }) => {
        if (where.id !== row.id) return { count: 0 }
        if ('preparedExecution' in where) {
          const expected = (where.preparedExecution as { equals: unknown }).equals
          const matches = JSON.stringify(row.preparedExecution) === JSON.stringify(expected)
            || (row.preparedExecution === null && typeof expected === 'object' && expected !== null
              && !('runId' in (expected as object)))
          if (!matches) return { count: 0 }
        }
        row.preparedExecution = data.preparedExecution
        return { count: 1 }
      },
    },
  }
  return { prisma: prisma as never, row }
}

const claim = (prisma: never, runId = RUN_ID, batchMessageIds?: string[]) =>
  claimPreparedCardCall(prisma, { messageId: ANSWER_ID, ...(batchMessageIds ? { batchMessageIds } : {}) }, {
    agent: { id: AGENT_ID }, run: { id: runId },
  })

test('the answer’s run takes the pressed button’s prepared call, once', async () => {
  const { prisma, row } = cardStore()
  const first = await claim(prisma)
  assert.deepEqual(first, {
    cardId: CARD_ID,
    call: {
      arguments: book.arguments,
      toolCallId: 'prepared_0f6c1c504c1b4d5e9d402b7b5f7e8a01',
      toolName: 'room_book',
    },
  })
  assert.deepEqual(row.preparedExecution, { runId: RUN_ID })

  // The same run back after a crash picks its own claim up again…
  assert.ok(await claim(prisma))
  // …but a restarted run, or any other, asks the model instead.
  assert.equal(await claim(prisma, OTHER_RUN_ID), null)

  await recordPreparedCardOutcome(prisma, first!, { preparedCompleted: true, runId: RUN_ID })
  assert.deepEqual(row.preparedExecution, { outcome: 'succeeded', runId: RUN_ID })
  assert.equal(await claim(prisma), null, 'a finished call is never run again')
})

test('nothing is prepared for a button without a call, another agent’s card, or a batch', async () => {
  assert.equal(await claim(cardStore({ resolvedActionKey: 'other' }).prisma), null)
  assert.equal(await claim(cardStore({ agentId: OTHER_RUN_ID }).prisma), null)
  assert.equal(await claim(cardStore({ status: 'open' }).prisma), null)
  assert.equal(await claim(cardStore({ preparedActions: null }).prisma), null)
  assert.equal(await claim(cardStore().prisma, RUN_ID, [ANSWER_ID, OTHER_RUN_ID]), null)
})

const card = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  title: 'Book the Aquarium room',
  blocks: [{ type: 'text', markdown: 'Which slot?' }],
  actions: [
    { key: 'thursday', label: 'Thu 10:00', style: 'primary', submits: false },
    { key: 'friday', label: 'Fri 14:00', style: 'secondary', submits: false },
  ],
  ...overrides,
})

const post = (input: Record<string, unknown>) =>
  runCardPostTool({ prisma: {} } as unknown as BuiltinToolRuntimeContext, input)

test('a prepared button is refused where the press could not make the decision whole', async () => {
  await assert.rejects(post({ card: card(), prepared: { saturday: book } }), /not one of this card/)
  await assert.rejects(post({ card: card(), prepared: { friday: book }, wait: true }), /cannot also wait/)
  await assert.rejects(post({
    card: card({
      blocks: [{ type: 'input', key: 'note', label: 'Note', input: 'text' }],
      actions: [{ key: 'friday', label: 'Fri 14:00', style: 'primary', submits: true }],
    }),
    prepared: { friday: book },
  }), /no input, choice or secret fields/)
  // A chosen answer could no more reach the prepared arguments than a typed one.
  await assert.rejects(post({
    card: card({
      blocks: [{
        type: 'choice', key: 'slot', label: 'Which slot?', mode: 'single',
        options: [{ value: 'thu', label: 'Thu 10:00' }, { value: 'fri', label: 'Fri 14:00' }],
      }],
      actions: [{ key: 'friday', label: 'Fri 14:00', style: 'primary', submits: true }],
    }),
    prepared: { friday: book },
  }), /no input, choice or secret fields/)
  await assert.rejects(post({
    card: card(), prepared: { friday: { arguments: {}, tool: 'card_post' } },
  }), /cannot post another card/)
  await assert.rejects(post({
    card: card(), prepared: { friday: { arguments: { blob: 'x'.repeat(20_000) }, tool: 'room_book' } },
  }), /too large/)
  // A valid preparation gets as far as needing the conversation.
  await assert.rejects(post({ card: card(), prepared: { friday: book } }), /current conversation/)
})

test('a call waiting on approval stays claimed, and the approved continuation runs it', async () => {
  const { prisma, row } = cardStore()
  const first = await claim(prisma)
  assert.ok(first)

  // The run suspended on the approval gate: its outcome is not written.
  await recordPreparedCardOutcome(prisma, first, { pendingApproval: { approvalId: 'a-1' }, runId: RUN_ID })
  assert.deepEqual(row.preparedExecution, { runId: RUN_ID })

  // A stranger cannot take it; the run that continues the claimant can, with the same call.
  assert.equal(await claim(prisma, OTHER_RUN_ID), null)
  const approved = await claim(prisma, APPROVED_RUN_ID)
  assert.deepEqual(approved?.call, first.call)
  assert.deepEqual(row.preparedExecution, { runId: APPROVED_RUN_ID })
  assert.equal(await claim(prisma, RUN_ID), null, 'the suspended run no longer owns it')
})

test('an approval continuation\'s payload call runs first, under a provider-safe id, and the model reads it', async () => {
  const { prisma, row } = cardStore()
  const approvalId = '3f2a1c50-4c1b-4d5e-9d40-2b7b5f7e8a07'
  const payloadCall = { arguments: { id: 'rec_1' }, toolCallId: `approval:${approvalId}`,
    toolName: 'mcp_crm_merge_records' }
  const prepared = await claimPreparedCardCall(prisma, {
    messageId: ANSWER_ID, preparedToolCalls: [payloadCall],
  }, { agent: { id: AGENT_ID }, run: { id: RUN_ID } })
  assert.deepEqual(prepared, {
    cardId: null,
    call: { ...payloadCall, toolCallId: 'approval_3f2a1c50_4c1b_4d5e_9d40_2b7b5f7e8a07' },
  })
  assert.equal(providerSafeToolCallId(payloadCall.toolCallId), prepared?.call.toolCallId)
  assert.match(prepared!.call.toolCallId, /^[A-Za-z0-9_]{1,64}$/)
  assert.equal(row.preparedExecution, null, 'a payload call claims no card')

  const loop = preparedLoopInput(prepared, async () => ({ done: true }) as never)
  assert.deepEqual(loop, { preparedToolCalls: [prepared!.call] })
  assert.equal('confirmPrepared' in loop, false, 'the continuation always hands its answer to the model')
  await recordPreparedCardOutcome(prisma, prepared!, { preparedCompleted: true, runId: RUN_ID })
  assert.equal(row.preparedExecution, null)
  assert.equal(isClaimedPreparedCall(prepared, payloadCall.toolName, payloadCall.arguments,
    prepared!.call.toolCallId), true)
})

test('a Dev start’s payload call runs first on a fresh run, exactly as written, and the assistant reads it', async () => {
  const { prisma, row } = cardStore()
  const startId = '5b1d2c50-4c1b-4d5e-9d40-2b7b5f7e8a08'
  const start = { arguments: { agent: 'codex', path: 'apps/web', root: 'nessie', task: 'Fix the pricing test.' },
    toolCallId: `dev-start:${startId}`, toolName: 'coding_session_start' }
  // A launch's own message answers no card, and the run continues nothing.
  const prepared = await claimPreparedCardCall(prisma, { messageId: startId, preparedToolCalls: [start] },
    { agent: { id: AGENT_ID }, run: { id: OTHER_RUN_ID } })
  assert.deepEqual(prepared, {
    cardId: null, call: { ...start, toolCallId: 'dev_start_5b1d2c50_4c1b_4d5e_9d40_2b7b5f7e8a08' },
  })
  assert.equal(row.preparedExecution, null, 'no card is claimed')
  assert.deepEqual(preparedLoopInput(prepared, null), { preparedToolCalls: [prepared!.call] })
  assert.equal(isClaimedPreparedCall(prepared, start.toolName, start.arguments, prepared!.call.toolCallId), true)
  assert.equal(isClaimedPreparedCall(prepared, start.toolName, { ...start.arguments, root: 'web' },
    prepared!.call.toolCallId), false, 'only the exact arguments bypass the model')
})
