import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readPostedByRunId } from '@nessie/schemas'

import { createAgentMessage } from './agent-message.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import type { RunContext } from './types.js'
import { foldWatchStatus } from './watch-status.js'

// A message a run posts remembers which run posted it, so the run's thought
// process — with the people who directed it — stays reachable from that
// message after the run has ended (docs/standards/reply-threads.md → "Reply
// placement + thinking bubbles"). Only in the run's own thread: the thought
// log is read through that thread and nowhere else.

const RUN_ID = '00000000-0000-4000-8000-0000000000a1'
const OWN_THREAD = '00000000-0000-4000-8000-0000000000b1'
const OTHER_THREAD = '00000000-0000-4000-8000-0000000000b2'

const runContext = (): RunContext => ({
  boundAgentIds: [],
  channel: { id: 'room-1', organizationId: 'org-1', projectId: 'project-1', teamId: 'team-1' },
  consumedSources: createConsumedSourceSink(),
  run: { id: RUN_ID, threadId: OWN_THREAD },
}) as unknown as RunContext

type Written = { metadata: unknown[]; updates: unknown[] }

const recordingTx = (written: Written, existing: { id: string; metadata: unknown } | null = null) => ({
  $executeRaw: async () => 0,
  message: {
    create: async ({ data }: { data: { content: string; metadata?: unknown; role: string; threadId: string } }) => {
      written.metadata.push(data.metadata)
      return { content: data.content, createdAt: new Date(), id: 'message-1', role: data.role, threadId: data.threadId }
    },
    // The rolling watch's own line, then "nothing was said after it".
    findFirst: async ({ where }: { where: { id?: unknown } }) =>
      where.id === undefined && existing ? { createdAt: new Date(0), ...existing } : null,
    update: async ({ data }: { data: { metadata?: unknown } }) => {
      written.updates.push(data.metadata)
      return {}
    },
  },
  messageBasisScope: { createMany: async () => ({ count: 0 }) },
  messageDisclosureSource: { createMany: async () => ({ count: 0 }) },
  runBasisScope: { createMany: async () => ({ count: 0 }) },
})

const post = async (draft: Parameters<typeof createAgentMessage>[2]) => {
  const written: Written = { metadata: [], updates: [] }
  await createAgentMessage(recordingTx(written) as never, runContext(), draft)
  return written.metadata[0]
}

test('the run\'s reply records the run that posted it, beside its own metadata', async () => {
  const metadata = await post({
    agentId: 'agent-1', content: 'Totals by supplier are below.', metadata: { todoRef: { todoId: 't-1' } },
    role: 'assistant', threadId: OWN_THREAD,
  })
  assert.deepEqual(metadata, { postedByRunId: RUN_ID, todoRef: { todoId: 't-1' } })
  assert.equal(readPostedByRunId(metadata), RUN_ID)
})

test('a reply with no metadata of its own still records its run', async () => {
  const metadata = await post({ agentId: 'agent-1', content: 'Hotovo.', role: 'assistant', threadId: OWN_THREAD })
  assert.deepEqual(metadata, { postedByRunId: RUN_ID })
})

test('a pause, stop or failure notice in the run\'s thread records it too', async () => {
  const notices = [
    { runStop: { notice: { continuable: true, key: 'paused', partial: false, version: 1 } } },
    { runStop: { notice: { key: 'cancelled', partial: true, version: 1 } } },
    { agentFailureNotice: { key: 'credits_exhausted' } },
    { approvalGate: { notice: { key: 'approval_ticket', partial: false, version: 1 } } },
  ]
  for (const notice of notices) {
    const metadata = await post({ agentId: 'agent-1', content: 'notice', metadata: notice, role: 'assistant',
      threadId: OWN_THREAD })
    assert.deepEqual(metadata, { ...notice, postedByRunId: RUN_ID })
  }
})

test('a post into another conversation does not point back at this run', async () => {
  // An opener, a hand-off or a message to somebody else: its readers would
  // ask that conversation for a run it does not hold.
  assert.equal(await post({ agentId: 'agent-1', content: 'Hi Anna', role: 'assistant', threadId: OTHER_THREAD }),
    undefined)
  const card = { agentCard: { cardId: 'card-1' } }
  assert.deepEqual(await post({ agentId: 'agent-1', content: 'card', metadata: card, role: 'assistant',
    threadId: OTHER_THREAD }), card)
})

test('a rolling watch line edited in place names the sweep that wrote its words', async () => {
  const written: Written = { metadata: [], updates: [] }
  const watchStatus = { lastRunAt: '2026-10-12T08:00:00.000Z', lastRunId: 'run-0', runCount: 3, triggerId: 'trig-1' }
  await foldWatchStatus(
    recordingTx(written, { id: 'status-1', metadata: { postedByRunId: 'run-0', watchStatus } }) as never,
    runContext(),
    { agentId: 'agent-1', content: 'Všechno v pořádku, nic nového.', lastRunId: RUN_ID,
      now: new Date('2026-10-12T09:00:00.000Z'), threadId: OWN_THREAD, triggerId: 'trig-1' },
  )
  assert.equal(written.metadata.length, 0, 'edited, not posted again')
  assert.equal(readPostedByRunId(written.updates[0]), RUN_ID)
})
