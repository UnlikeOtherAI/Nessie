import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import type { Prisma, PrismaClient } from '@prisma/client'
import type { PgRealtimeTransport } from '@nessie/runtime'
import {
  createThinkingRecorder,
  REASONING_FLUSH_BYTES,
  REASONING_FLUSH_MS,
} from './thinking-recorder.js'

const RUN_ID = '00000000-0000-0000-0000-0000000000d1'
const THREAD_ID = '00000000-0000-0000-0000-0000000000e1'

type Written = { content: string; kind: string }
type Published = { event: string; data: Record<string, unknown> }
type Linked = { chunkId: bigint; runId: string; toolCallId: string }

const makeHarness = (options: { failTx?: boolean; failWrites?: boolean; isRestricted?: () => boolean } = {}) => {
  const written: Written[] = []
  const published: Published[] = []
  const linked: Linked[] = []
  // What went through the caller's transaction rather than the recorder's own client.
  const inTransaction: Array<Written & { messageId: string | null }> = []
  // One id sequence for both clients, as Postgres has.
  let nextId = 1n

  // The steering claim's transaction, as `appendMessage` is handed it.
  const tx = {
    runThinkingChunk: {
      create: async (args: { data: Written & { messageId: string | null } }) => {
        if (options.failTx) throw new Error('claim transaction aborted')
        written.push({ content: args.data.content, kind: args.data.kind })
        inTransaction.push({ content: args.data.content, kind: args.data.kind, messageId: args.data.messageId })
        const id = nextId
        nextId += 1n
        return { id }
      },
    },
  } as unknown as Prisma.TransactionClient

  const prisma = {
    runThinkingChunk: {
      create: async (args: { data: Written }) => {
        if (options.failWrites) {
          throw new Error('db down')
        }
        written.push({ content: args.data.content, kind: args.data.kind })
        const id = nextId
        nextId += 1n
        return { id }
      },
      update: async (args: { data: { content: string }; where: { id: bigint } }) => {
        const index = Number(args.where.id) - 1
        written[index] = { ...written[index]!, content: args.data.content }
        return { id: args.where.id }
      },
      updateMany: async (args: { data: { toolCallId: string }; where: { id: bigint; runId: string } }) => {
        linked.push({ chunkId: args.where.id, runId: args.where.runId, toolCallId: args.data.toolCallId })
        return { count: 1 }
      },
    },
  } as unknown as PrismaClient

  const realtimeTransport = {
    publishSse: async (_threadId: string, event: string, data: Record<string, unknown>) => {
      published.push({ data, event })
      return undefined as never
    },
  } as unknown as Pick<PgRealtimeTransport, 'publishSse'>

  const recorder = createThinkingRecorder({
    prisma,
    isRestricted: options.isRestricted,
    realtimeTransport,
    runId: RUN_ID,
    threadId: THREAD_ID,
  })
  return { inTransaction, linked, published, recorder, tx, written }
}

test('small reasoning deltas coalesce until close', async () => {
  const { published, recorder, written } = makeHarness()

  await recorder.appendReasoning('Think')
  await recorder.appendReasoning('ing ')
  await recorder.appendReasoning('about it.')
  assert.equal(written.length, 0, 'nothing is written before a flush threshold')

  await recorder.close()
  assert.deepEqual(written, [{ content: 'Thinking about it.', kind: 'reasoning' }])
  assert.equal(published.length, 1)
  assert.equal(published[0]!.event, 'stream.reasoning')
  assert.equal(published[0]!.data.content, 'Thinking about it.')
  assert.equal(published[0]!.data.runId, RUN_ID)
})

test('chunk ids are published as strings (BigInt is not JSON-serializable)', async () => {
  const { published, recorder } = makeHarness()

  await recorder.appendReasoning('one')
  await recorder.close()
  assert.equal(typeof published[0]!.data.chunkId, 'string')
  assert.equal(published[0]!.data.chunkId, '1')
  assert.doesNotThrow(() => JSON.stringify(published[0]!.data))
})

test('a buffer at or above the size threshold flushes immediately', async () => {
  const { recorder, written } = makeHarness()

  await recorder.appendReasoning('x'.repeat(REASONING_FLUSH_BYTES - 1))
  assert.equal(written.length, 0)

  await recorder.appendReasoning('y')
  assert.equal(written.length, 1)
  assert.equal(written[0]!.content.length, REASONING_FLUSH_BYTES)

  // The buffer is drained by the flush, so the next close writes nothing.
  await recorder.close()
  assert.equal(written.length, 1)
})

test('a waiting buffer flushes on its own once the age threshold passes', async () => {
  const { recorder, written } = makeHarness()

  await recorder.appendReasoning('slow thought')
  assert.equal(written.length, 0)

  await delay(REASONING_FLUSH_MS * 3)
  assert.deepEqual(written, [{ content: 'slow thought', kind: 'reasoning' }])

  await recorder.close()
  assert.equal(written.length, 1, 'close does not re-emit an already flushed buffer')
})

test('a tool line flushes pending reasoning first, then records the tool chunk', async () => {
  const { published, recorder, written } = makeHarness()

  await recorder.appendReasoning('I should look at the channels.')
  await recorder.appendToolLine('channel_list')

  assert.deepEqual(written, [
    { content: 'I should look at the channels.', kind: 'reasoning' },
    { content: 'Using List Channels.', kind: 'tool' },
  ])
  assert.deepEqual(published.map((call) => call.event), [
    'stream.reasoning',
    'stream.thinking.tool',
  ])
  // Ids follow emission order, which is what lets a client merge history.
  assert.deepEqual(published.map((call) => call.data.chunkId), ['1', '2'])
})

test('tool lines describe the action without including its arguments', async () => {
  const { recorder, written } = makeHarness()

  await recorder.appendToolLine('channel_list')
  assert.deepEqual(written, [{ content: 'Using List Channels.', kind: 'tool' }])
})

test('a line the run describes is recorded as given, and still links its ToolCall', async () => {
  const { linked, published, recorder, written } = makeHarness()

  await recorder.appendToolLine('mcp_crm_record_create', 'call_create', 'Using DeepCRM: Create record.')
  await recorder.linkToolCall('call_create', 'tool-call-create')

  assert.deepEqual(written, [{ content: 'Using DeepCRM: Create record.', kind: 'tool' }])
  assert.equal(published[0]?.data.content, 'Using DeepCRM: Create record.')
  assert.deepEqual(linked, [{ chunkId: 1n, runId: RUN_ID, toolCallId: 'tool-call-create' }])
})

test('close is idempotent and stops later appends', async () => {
  const { recorder, written } = makeHarness()

  await recorder.appendReasoning('final thought')
  await recorder.close()
  await recorder.close()
  await recorder.close()
  assert.equal(written.length, 1)

  await recorder.appendReasoning('too late')
  await recorder.appendToolLine('channel_list')
  await recorder.close()
  assert.equal(written.length, 1, 'a closed recorder records nothing further')
})

test('recorder failures are swallowed — thinking capture never fails a run', async () => {
  const { published, recorder, written } = makeHarness({ failWrites: true })

  await recorder.appendReasoning('x'.repeat(REASONING_FLUSH_BYTES))
  await recorder.appendToolLine('channel_list')
  await recorder.close()

  assert.equal(written.length, 0)
  assert.equal(published.length, 0, 'a failed durable write publishes nothing')
})

test('a watching call rewrites its own tool line in place, under the same chunk id', async () => {
  const { published, recorder, written } = makeHarness()

  await recorder.appendToolLine('coding_session_wait')
  await recorder.appendToolLine('kb_search')
  await recorder.replaceToolLine('coding_session_wait', 'Claude Code: working — 3 steps (Bash 2, Edit 1)')
  await recorder.replaceToolLine('coding_session_wait', 'Claude Code: working — 14 steps (Bash 7, Edit 3)')

  assert.deepEqual(written, [
    { content: 'Claude Code: working — 14 steps (Bash 7, Edit 3)', kind: 'tool' },
    { content: 'Using KB Search.', kind: 'tool' },
  ], 'one row for the wait, however often it looks; the other tool’s line is untouched')
  assert.deepEqual(published.map((call) => [call.event, call.data.chunkId]), [
    ['stream.thinking.tool', '1'],
    ['stream.thinking.tool', '2'],
    ['stream.thinking.tool', '1'],
    ['stream.thinking.tool', '1'],
  ])
  assert.equal(published.at(-1)?.data.content, 'Claude Code: working — 14 steps (Bash 7, Edit 3)')

  // A tool that never had a line gets none.
  await recorder.replaceToolLine('coding_session_list', 'anything')
  assert.equal(written.length, 2)
  assert.equal(published.length, 4)
})

test('a rewritten tool line still names the ToolCall its call became', async () => {
  const { linked, recorder, written } = makeHarness()

  await recorder.appendToolLine('coding_session_wait', 'call_wait')
  await recorder.replaceToolLine('coding_session_wait', 'Claude Code: finished — 5 steps (Bash 5)')
  await recorder.linkToolCall('call_wait', 'tool-call-wait')

  assert.deepEqual(written, [
    { content: 'Claude Code: finished — 5 steps (Bash 5)', kind: 'tool' },
  ])
  assert.deepEqual(linked, [{ chunkId: 1n, runId: RUN_ID, toolCallId: 'tool-call-wait' }])
})

test('a tool line names the ToolCall it became, by the provider call id, once the call ends', async () => {
  const { linked, recorder } = makeHarness()

  // Two calls of one batch in flight at once, ending in the other order.
  await recorder.appendToolLine('kelpie_screenshot', 'call_a')
  await recorder.appendToolLine('web_search', 'call_b')
  await recorder.linkToolCall('call_b', 'tool-call-b')
  await recorder.linkToolCall('call_a', 'tool-call-a')
  // A call whose line was never written links nothing, nor does a second end.
  await recorder.linkToolCall('call_c', 'tool-call-c')
  await recorder.linkToolCall('call_a', 'tool-call-a')

  assert.deepEqual(linked, [
    { chunkId: 2n, runId: RUN_ID, toolCallId: 'tool-call-b' },
    { chunkId: 1n, runId: RUN_ID, toolCallId: 'tool-call-a' },
  ])
})

test('a provider call id two calls in flight share links neither line', async () => {
  const { linked, recorder, written } = makeHarness()

  await recorder.appendToolLine('kelpie_screenshot', 'call_0')
  await recorder.appendToolLine('kelpie_navigate', 'call_0')
  await recorder.linkToolCall('call_0', 'tool-call-1')
  await recorder.linkToolCall('call_0', 'tool-call-2')

  assert.equal(written.length, 2, 'both lines are still recorded')
  assert.deepEqual(linked, [], 'neither line is guessed at')

  // Once both have ended, the id is free for the next iteration's call.
  await recorder.appendToolLine('kelpie_screenshot', 'call_0')
  await recorder.linkToolCall('call_0', 'tool-call-3')
  assert.deepEqual(linked, [{ chunkId: 3n, runId: RUN_ID, toolCallId: 'tool-call-3' }])
})

test('completion status flushes old reasoning before the durable status and later work', async () => {
  const { recorder, written, published } = makeHarness()
  await recorder.appendReasoning('The joke is ready.')
  await recorder.appendStatus('checking_completion')
  assert.deepEqual(written, [
    { kind: 'reasoning', content: 'The joke is ready.' },
    { kind: 'status', content: 'checking_completion' },
  ])
  assert.equal(published.at(-1)?.event, 'stream.thinking.status')
  assert.equal(published.at(-1)?.data.chunkId, '2')
  await recorder.appendReasoning('I still need to save the requested record.')
  await recorder.close()
  assert.equal(written.at(-1)?.kind, 'reasoning')
  await recorder.appendStatus('continuing')
  assert.equal(written.length, 3)
})

test('restricted activity is durable but never broadcast into the room', async () => {
  const { recorder, written, published } = makeHarness({ isRestricted: () => true })
  await recorder.appendStatus('checking_completion')
  await recorder.close()
  assert.deepEqual(written, [{ kind: 'status', content: 'checking_completion' }])
  assert.deepEqual(published, [])
})

const MESSAGE_ID = '00000000-0000-0000-0000-0000000000f1'

test('a message chunk flushes the reasoning before it and is written in the caller\'s transaction', async () => {
  const { inTransaction, published, recorder, tx, written } = makeHarness()
  await recorder.appendReasoning('Projdu účtenky jednu po druhé.')

  const chunkId = await recorder.appendMessage(tx, {
    content: 'Preskoc krok 4, ta vrtacka je soukroma', messageId: MESSAGE_ID,
  })

  // The thought the message interrupted sorts before it.
  assert.deepEqual(written, [
    { content: 'Projdu účtenky jednu po druhé.', kind: 'reasoning' },
    { content: 'Preskoc krok 4, ta vrtacka je soukroma', kind: 'message' },
  ])
  assert.equal(chunkId, 2n)
  assert.deepEqual(inTransaction, [
    { content: 'Preskoc krok 4, ta vrtacka je soukroma', kind: 'message', messageId: MESSAGE_ID },
  ], 'only the message goes through the claim; the reasoning was the recorder\'s own')
  // Nothing about the message is on the wire before the caller commits.
  assert.deepEqual(published.map((call) => call.event), ['stream.reasoning'])
})

test('a failed message write fails the caller, and the recorder keeps working', async () => {
  const { published, recorder, tx, written } = makeHarness({ failTx: true })

  await assert.rejects(
    () => recorder.appendMessage(tx, { content: 'nimm lieber die Zahlen von 2024', messageId: null }),
    /claim transaction aborted/,
  )
  assert.equal(written.length, 0)
  assert.equal(published.length, 0)

  await recorder.appendToolLine('channel_list')
  assert.deepEqual(written, [{ content: 'Using List Channels.', kind: 'tool' }])
  assert.deepEqual(published.map((call) => call.event), ['stream.thinking.tool'])
})

test('a committed message chunk is announced by id and pointer, never by its words', async () => {
  const { published, recorder, tx } = makeHarness()
  const chat = await recorder.appendMessage(tx, { content: 'Skip step four.', messageId: MESSAGE_ID })
  const thought = await recorder.appendMessage(tx, { content: 'use teh 2024 rates pls', messageId: null })
  assert.equal(published.length, 0, 'a claim that rolls back here has announced nothing')

  await recorder.publishMessage({ chunkId: chat, messageId: MESSAGE_ID })
  await recorder.publishMessage({ chunkId: thought, messageId: null })

  assert.deepEqual(published, [
    { data: { chunkId: '1', messageId: MESSAGE_ID, runId: RUN_ID }, event: 'stream.thinking.message' },
    { data: { chunkId: '2', messageId: null, runId: RUN_ID }, event: 'stream.thinking.message' },
  ])
})

test('a restricted run\'s message chunk is durable but never announced into the room', async () => {
  const { published, recorder, tx, written } = makeHarness({ isRestricted: () => true })
  const chunkId = await recorder.appendMessage(tx, { content: 'Skip step four.', messageId: MESSAGE_ID })
  await recorder.publishMessage({ chunkId, messageId: MESSAGE_ID })
  assert.deepEqual(written, [{ content: 'Skip step four.', kind: 'message' }])
  assert.deepEqual(published, [])
})
