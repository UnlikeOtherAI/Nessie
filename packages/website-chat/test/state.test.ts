import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { WebsiteChatConversation, WebsiteChatMessage } from '@nessie/schemas'
import { previewState } from '../src/widget/preview.js'
import { initialState, reduce, type WidgetAction, type WidgetState } from '../src/widget/state.js'

const message = (id: string, author: WebsiteChatMessage['author'], authorName: string | null = null): WebsiteChatMessage =>
  ({ id, author, authorName, text: `text ${id}`, at: '2026-10-16T10:00:00.000Z' })

const conversation = (messages: WebsiteChatMessage[]): WebsiteChatConversation => ({
  conversationId: 'c1',
  visitorToken: 't1',
  cursor: null,
  state: 'open',
  handling: 'agent',
  messages,
})

const run = (actions: WidgetAction[], from: WidgetState = initialState('live')): WidgetState =>
  actions.reduce(reduce, from)

const messageIds = (state: WidgetState): string[] =>
  state.timeline.flatMap((entry) => (entry.kind === 'message' ? [entry.message.id] : []))

describe('the widget state', () => {
  it('walks form → chat → handover → resolved', () => {
    const form = initialState('live')
    assert.equal(form.stage, 'form')
    assert.equal(form.conversation, null)

    const chat = reduce(form, { type: 'conversation', conversation: conversation([message('m1', 'visitor')]) })
    assert.equal(chat.stage, 'chat')
    assert.deepEqual(chat.conversation, { conversationId: 'c1', visitorToken: 't1' })
    assert.deepEqual(messageIds(chat), ['m1'])
    assert.equal(chat.handling, 'agent')

    const handover = reduce(chat, { type: 'event', event: { type: 'handling', handling: 'person' } })
    assert.equal(handover.handling, 'person')
    assert.deepEqual(handover.timeline.at(-1), { kind: 'system', id: 'system-1', line: 'handedOver' })

    const again = reduce(handover, { type: 'event', event: { type: 'handling', handling: 'person' } })
    assert.equal(again.timeline.length, handover.timeline.length, 'a repeated hand-over adds no second line')

    const resolved = reduce(handover, { type: 'event', event: { type: 'state', state: 'resolved' } })
    assert.equal(resolved.stage, 'resolved')
  })

  it('announces a person by name before their first message', () => {
    const state = run([
      { type: 'conversation', conversation: conversation([message('m1', 'visitor')]) },
      { type: 'event', event: { type: 'message', message: message('m2', 'person', 'Jana') } },
      { type: 'event', event: { type: 'message', message: message('m3', 'person', 'Jana') } },
    ])
    assert.deepEqual(
      state.timeline.map((entry) => (entry.kind === 'system' ? `${entry.line}:${entry.line === 'joined' ? entry.name : ''}` : entry.message.id)),
      ['m1', 'joined:Jana', 'm2', 'm3'],
    )
  })

  it('draws the unread dot for a team message while closed and clears it on open', () => {
    const closed = run([{ type: 'conversation', conversation: conversation([message('m1', 'visitor')]) }])
    assert.equal(closed.open, false)
    const unread = reduce(closed, { type: 'event', event: { type: 'message', message: message('m2', 'agent', 'Support') } })
    assert.equal(unread.unread, true)
    const opened = reduce(unread, { type: 'open' })
    assert.equal(opened.unread, false)
    const whileOpen = reduce(opened, { type: 'event', event: { type: 'message', message: message('m3', 'agent', 'Support') } })
    assert.equal(whileOpen.unread, false)
    const ownEcho = reduce(closed, { type: 'event', event: { type: 'message', message: message('m4', 'visitor') } })
    assert.equal(ownEcho.unread, false, "the visitor's own message is never unread")
  })

  it('keeps one copy of a message the send answered and the poll echoed', () => {
    const state = run([
      { type: 'conversation', conversation: conversation([message('m1', 'visitor')]) },
      { type: 'sending' },
      { type: 'sent', message: message('m2', 'visitor') },
      { type: 'event', event: { type: 'message', message: message('m2', 'visitor') } },
    ])
    assert.deepEqual(messageIds(state), ['m1', 'm2'])
    assert.equal(state.sending, false)
  })

  it('shows typing until the team message lands, and keeps a failed draft', () => {
    const typing = run([
      { type: 'conversation', conversation: conversation([message('m1', 'visitor')]) },
      { type: 'event', event: { type: 'typing', author: 'agent', typing: true } },
    ])
    assert.equal(typing.typing, true)
    const landed = reduce(typing, { type: 'event', event: { type: 'message', message: message('m2', 'agent', 'Support') } })
    assert.equal(landed.typing, false)

    const failed = run([{ type: 'sending' }, { type: 'sendFailed' }], landed)
    assert.equal(failed.sending, false)
    assert.equal(failed.failed, true)
    const retried = reduce(failed, { type: 'sending' })
    assert.equal(retried.failed, false)
  })

  it('takes a form the server sent back without calling it a failure', () => {
    // The agreement sentence changed after the page loaded: the form is asked again, the draft kept, no Retry.
    const askedAgain = run([{ type: 'sending' }, { type: 'askAgain' }])
    assert.equal(askedAgain.sending, false)
    assert.equal(askedAgain.failed, false)
    assert.equal(askedAgain.stage, 'form')
  })

  it('resets to the form with the panel still open', () => {
    const state = run([
      { type: 'open' },
      { type: 'conversation', conversation: conversation([message('m1', 'visitor')]) },
      { type: 'event', event: { type: 'state', state: 'resolved' } },
      { type: 'reset' },
    ])
    assert.equal(state.open, true)
    assert.equal(state.stage, 'form')
    assert.equal(state.conversation, null)
    assert.deepEqual(state.timeline, [])
  })

  it('builds every preview state from the demo script', () => {
    const now = Date.parse('2026-10-16T10:00:00.000Z')
    assert.equal(previewState('closed', 'live', now).open, false)
    assert.equal(previewState('form', 'live', now).stage, 'form')
    assert.equal(previewState('offline', 'live', now).availability, 'leave_message')
    const chat = previewState('chat', 'live', now)
    assert.equal(chat.stage, 'chat')
    assert.equal(messageIds(chat).length, 4)
    const handover = previewState('handover', 'live', now)
    assert.equal(handover.handling, 'person')
    assert.equal(handover.timeline.at(-1)?.kind, 'system')
    assert.equal(previewState('resolved', 'live', now).stage, 'resolved')
  })
})
