import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import type { MoveConversationUpdatesResult } from '@nessie/schemas'

import {
  MOVE_CONVERSATION_UPDATES_ACTION_ID, conversationMoveAnswer, conversationMoveKeptState, conversationMoveNotice,
  createConversationMoveArrivals, createConversationMovePresses, mayMoveConversationUpdates,
  moveConversationUpdatesHeaderActions, readConversationMoveKept, withoutConversationMoveKept,
  type ConversationMoveDoorway, type ConversationMoved,
} from '../src/components/features/channels/move-conversation-updates'

/** "Move updates to a new conversation": who is offered it, and what each answer says. */

const t = (key: string) => key
const dm = { isGroupDm: false, type: 'dm' }
const bound = { agentId: 'agent', isGeneral: false, source: { kind: 'schedule' as const } }
const doorway = (notice: ConversationMoveDoorway['notice'] = null, offered = true): ConversationMoveDoorway => ({
  kept: null, notice, offered,
  onDismiss: () => undefined, onDismissKept: () => undefined, onMove: () => undefined, onRetry: () => undefined,
})

describe('who is offered the move', () => {
  it('is offered in a conversation of a one-person agent DM that something reports into', () => {
    assert.equal(mayMoveConversationUpdates({ channel: dm, conversation: bound, conversationAgentId: 'agent' }), true)
  })

  it('is not offered where nothing reports, in General, in a room, a group DM or with another agent', () => {
    const cases = [
      { channel: dm, conversation: { ...bound, source: null }, conversationAgentId: 'agent' },
      { channel: dm, conversation: { ...bound, isGeneral: true }, conversationAgentId: 'agent' },
      { channel: { type: 'channel' }, conversation: bound, conversationAgentId: 'agent' },
      { channel: { isGroupDm: true, type: 'dm' }, conversation: bound, conversationAgentId: 'agent' },
      { channel: dm, conversation: bound, conversationAgentId: 'other' },
      { channel: dm, conversation: bound, conversationAgentId: null },
      { channel: dm, conversation: null, conversationAgentId: 'agent' },
      { channel: null, conversation: bound, conversationAgentId: 'agent' },
    ]
    for (const input of cases) assert.equal(mayMoveConversationUpdates(input), false, JSON.stringify(input))
  })
})

describe('the header action', () => {
  it('is one low-priority action, held while the move is under way', () => {
    const [action, ...rest] = moveConversationUpdatesHeaderActions(doorway(), t)
    assert.equal(rest.length, 0)
    assert.equal(action?.id, MOVE_CONVERSATION_UPDATES_ACTION_ID)
    assert.equal(action?.label, 'child.move.headerAction')
    assert.equal(action?.disabled, false)
    assert.equal(moveConversationUpdatesHeaderActions(doorway({ kind: 'pending' }), t)[0]?.disabled, true)
    assert.deepEqual(moveConversationUpdatesHeaderActions(null, t), [])
  })

  it('goes when nothing reports here any more, while its notice stays for Try again', () => {
    // The server announces a move before it answers: a lost answer leaves the
    // notice with nothing left to offer a fresh move for.
    assert.deepEqual(moveConversationUpdatesHeaderActions(doorway({ kind: 'failed', message: 'x' }, false), t), [])
  })
})

describe('what the header says when the move did not happen', () => {
  it('words every refusal the route answers, and offers no retry for any', () => {
    for (const [code, status, key] of [
      ['NOTHING_TO_MOVE', 409, 'child.move.nothingToMove'],
      ['SKIP_WHEN_EMPTY', 409, 'child.move.skipWhenEmpty'],
      ['SAME_CONVERSATION', 409, 'child.move.sameConversation'],
      ['CLIENT_REQUEST_ID_REUSED', 409, 'child.move.requestReused'],
      ['DESTINATION_NOT_FOUND', 404, 'child.move.destinationGone'],
      ['DESTINATION_REFUSED', 422, 'child.move.destinationRefused'],
      ['THREAD_NOT_FOUND', 404, 'child.move.notFound'],
    ] as const) {
      assert.deepEqual(conversationMoveNotice(new ApiClientError('server English', code, status), t),
        { kind: 'refused', message: key }, code)
    }
  })

  it('never shows the server\'s English for a refusal it has no words for', () => {
    const notice = conversationMoveNotice(new ApiClientError('Server text', 'SOMETHING_NEW', 409), t)
    assert.deepEqual(notice, { kind: 'refused', message: 'child.move.failed' })
  })

  it('keeps the press for a busy server, a server failure or a lost connection', () => {
    assert.equal(conversationMoveNotice(new ApiClientError('Slow down', 'RATE_LIMITED', 429), t).kind, 'failed')
    assert.equal(conversationMoveNotice(new ApiClientError('Down', 'INTERNAL', 503), t).kind, 'failed')
    assert.equal(conversationMoveNotice(new ApiClientError('Broken', 'INTERNAL', 500), t).kind, 'failed')
    assert.deepEqual(conversationMoveNotice(new TypeError('fetch failed'), t),
      { kind: 'failed', message: 'child.move.failed' })
  })
})

describe('what stayed behind, said in the conversation the move opened', () => {
  const uuid = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`
  const [oldThread, newThread] = [uuid('01'), uuid('02')]
  const from = { channelId: uuid('03'), threadId: oldThread }
  const stayed = { id: uuid('04'), kind: 'schedule', name: null, reason: 'skip_when_empty', threadId: oldThread,
  } as MoveConversationUpdatesResult['keptBehind'][number]
  const result = { keptBehind: [stayed], repeated: false, threadId: newThread } as
    Pick<MoveConversationUpdatesResult, 'keptBehind' | 'repeated' | 'threadId'>

  it('travels in the navigation state and is read in the new conversation only', () => {
    const state = conversationMoveKeptState(result, from)
    assert.deepEqual(readConversationMoveKept(state, newThread),
      { channelId: from.channelId, fromThreadId: oldThread, items: [stayed], toThreadId: newThread })
    assert.equal(readConversationMoveKept(state, oldThread), null)
    assert.equal(readConversationMoveKept(state, null), null)
  })

  it('says nothing when everything moved, or when a repeat found the move already made', () => {
    assert.equal(conversationMoveKeptState({ ...result, keptBehind: [] }, from), undefined)
    assert.equal(conversationMoveKeptState({ ...result, repeated: true }, from), undefined)
  })

  it('is gone from the entry once dismissed, so a reload or Back does not say it again; other state stays', () => {
    const state = { ...conversationMoveKeptState(result, from), focusComposer: true }
    const dismissed = withoutConversationMoveKept(state)
    assert.equal(readConversationMoveKept(dismissed, newThread), null)
    assert.deepEqual(dismissed, { focusComposer: true })
    assert.equal(withoutConversationMoveKept(null), null)
    const foreign = { focusComposer: true }
    assert.equal(withoutConversationMoveKept(foreign), foreign, 'a state without it is left as it is')
  })

  it('reads nothing from a state that is not its own', () => {
    const nothingKept = { channelId: from.channelId, fromThreadId: oldThread, items: [], toThreadId: newThread }
    for (const state of [null, undefined, 'x', [], { focusComposer: true }, { conversationMoveKept: nothingKept }]) {
      assert.equal(readConversationMoveKept(state, newThread), null, JSON.stringify(state))
    }
  })
})

describe('a press of the move, per conversation', () => {
  const ids = () => { let next = 0; return () => `request-${++next}` }

  it('keeps each conversation\'s press apart: another conversation\'s press neither replaces nor ends it', () => {
    const presses = createConversationMovePresses(ids())
    const inA = presses.press('A')
    const inB = presses.press('B')
    assert.notEqual(inA.clientRequestId, inB.clientRequestId)
    // B's answer ends B's press only; A's failed press is still Try again's, with its request id.
    presses.end(inB)
    assert.deepEqual(presses.outstanding('A'), inA)
    assert.equal(presses.outstanding('B'), null)
    // Pressing again in A repeats A's press, so the server answers with the first move, not a second one.
    assert.deepEqual(presses.press('A'), inA)
  })

  it('starts a new press once the last one succeeded, was refused or dismissed', () => {
    const presses = createConversationMovePresses(ids())
    const first = presses.press('A')
    presses.end(first)
    const second = presses.press('A')
    assert.notEqual(second.clientRequestId, first.clientRequestId)
    // A late answer to an older press does not end the newer one.
    presses.end(first)
    assert.deepEqual(presses.outstanding('A'), second)
    presses.drop('A')
    assert.equal(presses.outstanding('A'), null)
  })
})

describe('an answer to a press', () => {
  const ids = () => { let next = 0; return () => `request-${++next}` }
  const failed = { kind: 'failed' as const, notice: { kind: 'failed' as const, message: 'child.move.failed' } }
  const refused = { kind: 'failed' as const, notice: { kind: 'refused' as const, message: 'child.move.notFound' } }

  it('opens the new conversation while its conversation is the layer on screen, else keeps it for coming back', () => {
    const presses = createConversationMovePresses(ids())
    assert.deepEqual(conversationMoveAnswer(presses, presses.press('A'), { kind: 'moved' }, 'A'),
      { notice: null, open: true, keep: false })
    // A page pushed over the conversation covers its layer: the reader is not pulled away, and the success waits.
    assert.deepEqual(conversationMoveAnswer(presses, presses.press('A'), { kind: 'moved' }, null),
      { notice: null, open: false, keep: true })
    assert.deepEqual(conversationMoveAnswer(presses, presses.press('A'), { kind: 'moved' }, 'B'),
      { notice: null, open: false, keep: true })
  })

  it('hands a kept success over once, when its own conversation is on screen again', () => {
    const arrivals = createConversationMoveArrivals()
    const result = { channelId: 'dm', keptBehind: [], repeated: false, threadId: 'new' } as unknown as
      ConversationMoved['result']
    arrivals.hold({ channelId: 'dm', result, threadId: 'A' })
    assert.equal(arrivals.take(null), null, 'still covered')
    assert.equal(arrivals.take('B'), null, 'another conversation on screen')
    assert.deepEqual(arrivals.take('A'), { channelId: 'dm', result, threadId: 'A' })
    assert.equal(arrivals.take('A'), null, 'opened once')
  })

  it('says nothing and opens nothing for a press that was dismissed or replaced', () => {
    const presses = createConversationMovePresses(ids())
    const dismissed = presses.press('A')
    presses.drop('A')
    assert.equal(conversationMoveAnswer(presses, dismissed, { kind: 'moved' }, 'A'), null)
    assert.equal(conversationMoveAnswer(presses, dismissed, failed, 'A'), null)
    // A newer press in the same conversation: the old answer neither overwrites its notice nor ends it.
    const newer = presses.press('A')
    assert.equal(conversationMoveAnswer(presses, dismissed, refused, 'A'), null)
    assert.equal(presses.isOutstanding(newer), true)
    assert.deepEqual(conversationMoveAnswer(presses, newer, failed, 'A'),
      { notice: failed.notice, open: false, keep: false })
    assert.equal(presses.isOutstanding(newer), true, 'a failure a retry may cure keeps the press')
    assert.deepEqual(conversationMoveAnswer(presses, newer, refused, 'A'),
      { notice: refused.notice, open: false, keep: false })
    assert.equal(presses.isOutstanding(newer), false, 'a refusal ends it')
  })

  it('is what the doorway acts on, and the doorway knows its layer is covered from the navigation framework', () => {
    const hook = readFileSync(new URL(
      '../src/components/features/channels/workspace/useConversationMoveDoorway.ts', import.meta.url), 'utf8')
    assert.match(hook, /const covered = useOverlayLayerCovered\(\)/)
    assert.match(hook, /onScreen\.current = covered \? null : activeThreadId/)
    // Back on screen, a kept success does what an on-screen one does.
    assert.match(hook, /const arrived = arrivals\.take\(onScreen\.current\)\n\s*if \(arrived\) openMoved\(arrived\)/)
    assert.match(hook, /else if \(answered\.keep\) arrivals\.hold\(moved\)/)
    assert.equal(hook.match(/conversationMoveAnswer\(presses, current,/g)?.length, 2, 'both answers ask it')
    assert.doesNotMatch(hook, /presses\.end\(/, 'only the answer rule ends a press')
  })
})
