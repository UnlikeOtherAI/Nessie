import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import type { WebsiteChatEvent } from '@nessie/schemas'
import { createDemoTransport, DEFAULT_DEMO_SCRIPT, DEMO_CONFIG } from '../src/transport/demo.js'

const REF = { conversationId: 'any', visitorToken: 'any' }
const START = {
  visitorId: 'visitor-0001',
  pageUrl: 'https://example.test/pricing',
  language: 'en-GB',
  message: 'Hi! Can I try Nessie before paying for it?',
}

const flush = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve) })

const kinds = (events: WebsiteChatEvent[]): string[] =>
  events.map((event) => (event.type === 'message' ? `message:${event.message.author}` : event.type))

describe('the demo transport', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-10-16T10:00:00.000Z') })
  })
  afterEach(() => {
    mock.timers.reset()
  })

  it('answers the script defaults as its config and never resumes', async () => {
    const transport = createDemoTransport()
    assert.equal(await transport.config(), DEMO_CONFIG)
    assert.equal(await transport.resume('x', 'y'), null)
  })

  it('plays the first agent turn after start: typing at once, the message after the delay', async () => {
    const transport = createDemoTransport({ replyDelayMs: 900 })
    const conversation = await transport.start(START)
    assert.equal(conversation.messages.length, 1)
    assert.equal(conversation.messages[0]?.text, START.message)
    assert.equal(conversation.messages[0]?.author, 'visitor')

    const first = await transport.events(REF, null, 25_000)
    assert.deepEqual(kinds(first.events), ['typing'])
    assert.equal(first.cursor, '1')

    let settled = false
    const second = transport.events(REF, first.cursor, 25_000).then((result) => {
      settled = true
      return result
    })
    mock.timers.tick(899)
    await flush()
    assert.equal(settled, false, 'the message is not due yet')
    mock.timers.tick(1)
    const result = await second
    assert.deepEqual(kinds(result.events), ['message:agent'])
    const event = result.events[0]
    assert.ok(event?.type === 'message')
    assert.equal(event.message.text, DEFAULT_DEMO_SCRIPT[1]?.text)
    assert.equal(event.message.authorName, 'Support')
    assert.equal(result.cursor, '2')
  })

  it('schedules the next turn on each send and wakes a waiting poll', async () => {
    const transport = createDemoTransport({ replyDelayMs: 300 })
    await transport.start(START)
    mock.timers.tick(300)
    const opening = await transport.events(REF, null, 25_000)
    assert.deepEqual(kinds(opening.events), ['typing', 'message:agent'])

    const waiting = transport.events(REF, opening.cursor, 25_000)
    const sent = await transport.send(REF, { text: 'Yes please. Does the trial include agents?', clientId: 'client-0001' })
    assert.equal(sent.author, 'visitor')
    const woken = await waiting
    assert.deepEqual(kinds(woken.events), ['typing'], 'the send wakes the poll with the typing event')

    mock.timers.tick(300)
    const reply = await transport.events(REF, woken.cursor, 25_000)
    assert.deepEqual(kinds(reply.events), ['message:agent'])
    const event = reply.events[0]
    assert.ok(event?.type === 'message')
    assert.equal(event.message.text, DEFAULT_DEMO_SCRIPT[3]?.text)
  })

  it('returns empty after waitMs when the script is spent', async () => {
    const transport = createDemoTransport({ replyDelayMs: 100 })
    await transport.start(START)
    mock.timers.tick(100)
    const first = await transport.events(REF, null, 1_000)
    await transport.send(REF, { text: 'again', clientId: 'client-0002' })
    mock.timers.tick(100)
    const second = await transport.events(REF, first.cursor, 1_000)
    assert.equal(second.events.length, 2)

    let settled = false
    const empty = transport.events(REF, second.cursor, 1_000).then((result) => {
      settled = true
      return result
    })
    mock.timers.tick(999)
    await flush()
    assert.equal(settled, false)
    mock.timers.tick(1)
    const result = await empty
    assert.deepEqual(result.events, [])
    assert.equal(result.cursor, second.cursor)
  })

  it('hands over before a person speaks in a custom script', async () => {
    const transport = createDemoTransport({
      replyDelayMs: 50,
      script: [
        { author: 'visitor', text: 'Hello' },
        { author: 'person', authorName: 'Jana', text: 'Hi, Jana here.' },
      ],
    })
    await transport.start({ ...START, message: 'Hello' })
    mock.timers.tick(50)
    const result = await transport.events(REF, null, 1_000)
    assert.deepEqual(kinds(result.events), ['handling', 'typing', 'message:person'])
  })
})
