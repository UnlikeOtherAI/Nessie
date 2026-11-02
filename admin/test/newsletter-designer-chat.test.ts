import assert from 'node:assert/strict'
import test from 'node:test'

import { NEWSLETTER_DEFAULT_STYLE, type NewsletterDesignerState, type NewsletterEmailDocument } from '@nessie/schemas'

import { applyNewsletterDesignerChange } from '../src/facades/comms-newsletter/designer'
import { applyChatStreamEvent, type DesignerChatState } from '../src/facades/designer/chat-stream'

// The newsletter designer in the browser (docs/standards/newsletter.md →
// "Agents"): a streamed change made on the canvas's own email, a change the
// canvas cannot take answered with why, and the events both designers share.

const email = (): NewsletterEmailDocument => ({
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  content: [
    { type: 'Heading', props: { id: 'title', align: 'left', level: 'h1', text: 'October news' } },
    { type: 'Button', props: { id: 'cta', align: 'center', label: 'Shop', url: 'https://acme.example/shop' } },
  ],
})

const canvas = (): NewsletterDesignerState => ({ document: email(), subject: 'New beans', previewText: '' })

test('a streamed change is made on the canvas\'s own email', () => {
  const updated = applyNewsletterDesignerChange(canvas(), { op: 'update', id: 'title', props: { text: 'Říjen' } })
  assert.ok(updated.ok)
  assert.deepEqual(updated.state.document.content[0]?.props, { id: 'title', align: 'left', level: 'h1', text: 'Říjen' })
  const subject = applyNewsletterDesignerChange(canvas(), { op: 'meta', subject: 'Čerstvě upraženo' })
  assert.ok(subject.ok)
  assert.deepEqual([subject.state.subject, subject.state.previewText], ['Čerstvě upraženo', ''])
  // A change of the subject leaves the email the very object it was: nothing to hand the canvas.
  const before = canvas()
  const untouched = applyNewsletterDesignerChange(before, { op: 'meta', previewText: 'Three new coffees' })
  assert.ok(untouched.ok && untouched.state.document === before.document)
})

test('a change the canvas cannot take is refused with why, never half made', () => {
  // The person removed the block while the designer worked.
  assert.deepEqual(applyNewsletterDesignerChange(canvas(), { op: 'remove', id: 'intro' }), {
    ok: false, reason: 'There is no block "intro". The blocks are: title, cta.',
  })
  // Whatever arrives that is not an operation changes nothing.
  for (const change of [undefined, null, 'remove the heading', { op: 'explode' }, { op: 'update', id: 'title' }, { name: 'email_set' }]) {
    assert.deepEqual(applyNewsletterDesignerChange(canvas(), change), {
      ok: false, reason: 'The canvas was sent a change it does not know.',
    })
  }
})

const reduce = (state: DesignerChatState, event: string, data: Record<string, unknown>) => {
  let next = state
  const handled = applyChatStreamEvent(event, data, (update) => {
    next = typeof update === 'function' ? update(next) : update
  })
  return { handled, state: next }
}

const streaming: DesignerChatState = {
  error: null,
  input: '',
  messages: [{ role: 'user', content: 'zkrať nadpis' }, { role: 'assistant', content: '' }],
  status: null,
  streaming: true,
  thinking: true,
}

test('the words, the status and an error are every designer\'s; a tool call is its own', () => {
  const first = reduce(streaming, 'text.delta', { content: 'Nadpis ' })
  const second = reduce(first.state, 'text.delta', { content: 'je kratší.' })
  assert.deepEqual(second.state.messages.at(-1), { role: 'assistant', content: 'Nadpis je kratší.' })
  assert.deepEqual([second.state.thinking, second.state.status], [false, null])

  assert.deepEqual(reduce(streaming, 'status', { message: 'Searching' }).state.status, 'Searching')
  assert.equal(reduce({ ...streaming, thinking: false }, 'reasoning.delta', { content: '…' }).state.thinking, true)
  for (const [code, shown] of [
    ['CREDITS_EXHAUSTED', 'CREDITS_EXHAUSTED'], ['BUDGET_EXCEEDED', 'BUDGET_EXCEEDED'], ['SOMETHING_ELSE', 'UNAVAILABLE'],
    [undefined, 'UNAVAILABLE'],
  ] as const) {
    assert.deepEqual(reduce(streaming, 'error', { code }).state.error, { code: shown })
  }
  for (const event of ['tool_call.start', 'tool_call.delta', 'tool_call.done', 'done']) {
    const { handled, state } = reduce(streaming, event, { id: 'call', name: 'email_set' })
    assert.deepEqual([handled, state], [false, streaming])
  }
})
