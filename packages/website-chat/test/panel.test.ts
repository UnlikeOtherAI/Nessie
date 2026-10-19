import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { WebsiteChatPublicConfig } from '@nessie/schemas'
import type { RenderContext } from '../src/widget/context.js'
import { shownHandling, statusLine } from '../src/widget/render-panel.js'
import { initialState, reduce } from '../src/widget/state.js'
import { WORDS } from '../src/words.js'

/*
 * Who the panel says is answering. The AI disclosure under the header is shown
 * exactly when this reads `agent` (mount.ts), so these cases are the
 * disclosure's: before a conversation an automatic agent answers, a person's
 * take-over ends it, and a panel taking a message for later shows none.
 */

const context = (agent: { name: string } | null): RenderContext => ({
  doc: undefined as unknown as Document,
  language: 'en-GB',
  words: WORDS['en-GB'],
  config: {
    key: 'wc_test',
    responder: { teamName: 'Acme', agent: agent ? { ...agent, avatarUrl: null } : null },
    availability: 'live',
  } as WebsiteChatPublicConfig,
})

describe('who the panel says is answering', () => {
  it('names the agent before the first message when one replies automatically', () => {
    const state = initialState('live')
    assert.equal(shownHandling(context({ name: 'Support' }), state), 'agent')
    assert.equal(statusLine(context({ name: 'Support' }), state), WORDS['en-GB'].statusAgent)
    assert.equal(shownHandling(context(null), state), 'waiting')
  })

  it('follows the conversation: a person taking over ends the agent', () => {
    const agent = context({ name: 'Support' })
    const chat = reduce(initialState('live'), {
      type: 'conversation',
      conversation: { conversationId: 'c1', visitorToken: 't', cursor: null, state: 'open', handling: 'agent', messages: [] },
    })
    assert.equal(shownHandling(agent, chat), 'agent')
    const handedOver = reduce(chat, { type: 'event', event: { type: 'handling', handling: 'person' } })
    assert.equal(shownHandling(agent, handedOver), 'person')
    // Once there is a conversation its handling decides, whatever the config said when the page loaded.
    const people = reduce(chat, { type: 'event', event: { type: 'handling', handling: 'waiting' } })
    assert.equal(shownHandling(context(null), reduce(people, { type: 'event', event: { type: 'handling', handling: 'agent' } })),
      'agent')
  })

  it('says nobody answers now while the panel takes a message for later', () => {
    assert.equal(shownHandling(context({ name: 'Support' }), initialState('leave_message')), 'leave_message')
  })

  it('has the disclosure in the widget\'s own words in every language', () => {
    for (const words of Object.values(WORDS)) assert.ok(words.aiDisclosure.trim().length > 0)
  })
})
