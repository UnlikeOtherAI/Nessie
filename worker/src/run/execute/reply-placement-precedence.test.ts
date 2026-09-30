import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveReplyRootMessageId } from './reply-placement.js'

const TRIGGER_MESSAGE_ID = '00000000-0000-0000-0000-000000000011'
const ORGANIZATION_ID = '00000000-0000-0000-0000-0000000000c1'
const RUN_ID = '00000000-0000-0000-0000-0000000000d1'
const TEAM_ID = '00000000-0000-0000-0000-000000000055'
const THREAD_ID = '00000000-0000-0000-0000-0000000000e1'
const ROOT_MESSAGE_ID = '00000000-0000-0000-0000-000000000022'

const HANDOFF_LOCATOR = {
  messageId: TRIGGER_MESSAGE_ID,
  organizationId: ORGANIZATION_ID,
  runId: RUN_ID,
  teamId: TEAM_ID,
  threadId: THREAD_ID,
}

// Full precedence matrix: handoff × in-thread trigger × placement judgement.
// Reading down the table, each row states which rule won and why.
const PRECEDENCE_MATRIX: Array<{
  expected: string | undefined
  handoff: boolean
  placement: 'thread' | 'channel' | null
  triggerRootMessageId: string | null
  why: string
}> = [
  // 1. Handoff carve-out wins over everything else, unconditionally.
  { expected: undefined, handoff: true, placement: null, triggerRootMessageId: null, why: 'handoff, top-level trigger' },
  { expected: undefined, handoff: true, placement: 'thread', triggerRootMessageId: null, why: 'handoff beats a thread judgement' },
  { expected: undefined, handoff: true, placement: 'channel', triggerRootMessageId: null, why: 'handoff, channel judgement' },
  { expected: undefined, handoff: true, placement: null, triggerRootMessageId: ROOT_MESSAGE_ID, why: 'handoff beats an in-thread trigger' },
  { expected: undefined, handoff: true, placement: 'thread', triggerRootMessageId: ROOT_MESSAGE_ID, why: 'handoff beats both' },
  { expected: undefined, handoff: true, placement: 'channel', triggerRootMessageId: ROOT_MESSAGE_ID, why: 'handoff beats both' },
  // 2. A trigger already inside a reply thread stays there — structural
  //    continuity outranks the model's placement judgement.
  { expected: ROOT_MESSAGE_ID, handoff: false, placement: null, triggerRootMessageId: ROOT_MESSAGE_ID, why: 'in-thread trigger, no judgement' },
  { expected: ROOT_MESSAGE_ID, handoff: false, placement: 'thread', triggerRootMessageId: ROOT_MESSAGE_ID, why: 'in-thread trigger, thread judgement' },
  { expected: ROOT_MESSAGE_ID, handoff: false, placement: 'channel', triggerRootMessageId: ROOT_MESSAGE_ID, why: 'in-thread trigger outranks a channel judgement' },
  // 3./4. Top-level trigger: the judgement decides, defaulting to a thread.
  { expected: undefined, handoff: false, placement: 'channel', triggerRootMessageId: null, why: 'standalone contribution to the room' },
  { expected: TRIGGER_MESSAGE_ID, handoff: false, placement: 'thread', triggerRootMessageId: null, why: 'answer belongs to the asker' },
  { expected: TRIGGER_MESSAGE_ID, handoff: false, placement: null, triggerRootMessageId: null, why: 'no judgement ≡ #233 default' },
]

for (const row of PRECEDENCE_MATRIX) {
  const label = `handoff=${row.handoff} root=${row.triggerRootMessageId ? 'set' : 'null'} placement=${row.placement}`
  test(`resolveReplyRootMessageId: ${label} → ${row.why}`, () => {
    assert.equal(
      resolveReplyRootMessageId(
        { id: TRIGGER_MESSAGE_ID, rootMessageId: row.triggerRootMessageId },
        row.handoff ? HANDOFF_LOCATOR : null,
        row.placement,
      ),
      row.expected,
    )
  })
}

const EARLIER_MESSAGE_ID = '00000000-0000-0000-0000-000000000088'

// One-on-one rooms: Jev can place the answer under the earlier message the
// trigger goes back to. It ranks after the two structural rules above it.
test('a one-on-one answer Jev placed under an earlier message attaches to that thread', () => {
  const topLevel = { id: TRIGGER_MESSAGE_ID, rootMessageId: null }
  assert.equal(resolveReplyRootMessageId(topLevel, null, 'thread', EARLIER_MESSAGE_ID), EARLIER_MESSAGE_ID)
  // A turn written inside a thread keeps its own thread...
  assert.equal(
    resolveReplyRootMessageId({ ...topLevel, rootMessageId: ROOT_MESSAGE_ID }, null, 'thread', EARLIER_MESSAGE_ID),
    ROOT_MESSAGE_ID,
  )
  // ...and a DeepWater handoff stays top-level whatever was judged.
  assert.equal(resolveReplyRootMessageId(topLevel, HANDOFF_LOCATOR, 'thread', EARLIER_MESSAGE_ID), undefined)
})

