import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import type { ConnectedMailThreadSummary, EmailMessageRecord } from '@nessie/schemas'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { JSDOM } from 'jsdom'

import { asMailboxThread } from '../src/components/features/connected-mail/connected-mail-page-helpers.js'
import { queueDateLabel } from '../src/components/features/comms/inbox-format.js'
import { EmailMessageBody } from '../src/components/features/mailbox/EmailMessageBody.js'
import { mailSenderAddress } from '../src/components/features/mailbox/mail-sender.js'
import { MailConversation } from '../src/components/features/mailbox/MailConversation.js'
import {
  MailboxThreadList,
  MailboxWorkspace,
  type MailboxThreadSummary,
} from '../src/components/features/mailbox/MailboxWorkspace.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const source = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const renderConversation = (props: Parameters<typeof MailConversation>[0]): string =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(MailConversation, props)))

const thread = (overrides: Partial<MailboxThreadSummary> = {}): MailboxThreadSummary => ({
  awaitingApproval: false,
  hasBounce: false,
  id: '00000000-0000-4000-8000-000000000001',
  lastMessageAt: '2026-09-04T09:00:00.000Z',
  messageCount: 2,
  participants: ['supplier@example.com'],
  snippet: 'The revised quote is attached.',
  subject: 'Revised quote',
  ...overrides,
})

const message = (overrides: Partial<EmailMessageRecord> = {}): EmailMessageRecord => ({
  attachments: [],
  ccAddresses: [],
  classification: 'normal',
  folder: 'inbox',
  holdReason: null,
  spamExpiresAt: null,
  deliveryState: 'sent',
  direction: 'inbound',
  fromAddress: 'supplier@example.com',
  fromName: 'Supplier',
  htmlBody: null,
  id: '00000000-0000-4000-8000-000000000002',
  occurredAt: '2026-09-04T09:00:00.000Z',
  snippet: 'The revised quote is attached.',
  subject: 'Revised quote',
  textBody: 'The revised quote is attached.',
  toAddresses: ['agent@nessie.example'],
  ...overrides,
})

test('mail threads are one keyboard-selectable listbox with a non-colour unread state', () => {
  const markup = renderToStaticMarkup(createElement(MailboxThreadList, {
    onSelect: () => undefined,
    selectedId: thread().id,
    threads: [thread({ unread: true })],
  }))

  assert.match(markup, /role="listbox"/)
  assert.match(markup, /role="option"/)
  assert.match(markup, /aria-selected="true"/)
  assert.match(markup, /Unread/)
  assert.match(markup, /Messages: 2/)

  const unselected = renderToStaticMarkup(createElement(MailboxThreadList, {
    onSelect: () => undefined,
    threads: [thread(), thread({ id: '00000000-0000-4000-8000-000000000003' })],
  }))
  assert.match(unselected, /tabindex="0"/)
})

test('the workspace is bounded and changes its grid composition with the shell layout', () => {
  const render = (layout: 'single' | 'split'): string => renderToStaticMarkup(
    createElement(MailboxWorkspace, {
      conversation: createElement('section', null, 'Reading'),
      conversationList: createElement('aside', null, 'Threads'),
      layout,
    }),
  )

  const single = render('single')
  const split = render('split')
  assert.match(single, /data-layout="single"/)
  assert.match(single, /grid-rows/)
  assert.match(split, /data-layout="split"/)
  assert.match(split, /grid-cols/)
  assert.match(split, /min-h-0/)
  assert.match(split, /min-w-0/)
})

test('the conversation renderer keeps EmailMessageBody remote images opt-in', () => {
  const markup = renderConversation({
    scopeKey: 'mailbox:thread',
    messages: [message({
      htmlBody: '<img data-blocked-src="https://tracker.example/open.gif" alt="">',
    })],
    thread: thread(),
  })

  assert.match(markup, /Remote images are blocked/)
  assert.match(markup, /Load images/)
  assert.match(markup, /data-blocked-src=/)
})

test('the hosted page consumes the shared renderer without a bespoke dialog or navigation path', () => {
  const page = source('../src/pages/AgentMailboxPage.tsx')

  assert.match(page, /<MailboxWorkspace/)
  assert.match(page, /<MailboxThreadList/)
  assert.match(page, /<MailConversation/)
  assert.doesNotMatch(page, /<Dialog|useOverlay|navigate\(/)
  assert.doesNotMatch(page, /EmailMessageBody/)
})

test('MailConversation puts newest messages first and shows own remote images while blocking external ones', () => {
  const olderOwn = message({
    id: '00000000-0000-4000-8000-000000000010',
    direction: 'outbound',
    fromAddress: 'robin.volf@kilomayo.com',
    fromName: null,
    occurredAt: '2026-12-08T12:00:00.000Z',
    htmlBody: '<p>Older outreach body</p><img data-blocked-src="https://kilomayo.example/sig.png" alt="KiloMayo">',
    textBody: 'Older outreach body',
  })
  const newerExternal = message({
    id: '00000000-0000-4000-8000-000000000011',
    direction: 'inbound',
    fromAddress: 'martin@spirit-bar.cz',
    fromName: 'Martin Jagr',
    occurredAt: '2026-12-08T13:03:00.000Z',
    htmlBody: '<p>Newest reply body</p><img data-blocked-src="https://tracker.example/pixel.gif" alt="">',
    textBody: 'Newest reply body',
  })
  const markup = renderConversation({
    scopeKey: 'mailbox:newest-first',
    messages: [olderOwn, newerExternal],
    thread: thread(),
  })
  const newestPos = markup.indexOf('Newest reply body')
  const olderPos = markup.indexOf('Older outreach body')
  assert.ok(newestPos >= 0 && olderPos > newestPos, 'newest email renders on top of older messages')

  const ownMarkup = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(EmailMessageBody, {
    alwaysLoadImages: true,
    message: {
      ...olderOwn,
      direction: 'inbound',
      htmlBody: '<img data-blocked-src="https://kilomayo.example/sig.png" alt="KiloMayo">',
    },
  })))
  assert.doesNotMatch(ownMarkup, /Remote images are blocked/)
  assert.doesNotMatch(ownMarkup, /Load images/)
  assert.doesNotMatch(ownMarkup, /data-blocked-src=/)
  const frameSource = JSDOM.fragment(ownMarkup).querySelector('iframe')?.getAttribute('srcdoc')
  assert.ok(frameSource)
  const ownImage = JSDOM.fragment(frameSource).querySelector('img')
  assert.equal(ownImage?.getAttribute('src'), 'https://kilomayo.example/sig.png')

  assert.equal(mailSenderAddress('robin.volf@kilomayo.com'), 'robin.volf@kilomayo.com')
  assert.equal(mailSenderAddress('"Robin Volf" <Robin.Volf@KiloMayo.com>'), 'robin.volf@kilomayo.com')
})

test('connected mail threads without receivedAt keep lastMessageAt null and render no 1970 epoch date', () => {
  const undated: ConnectedMailThreadSummary = {
    flagged: false,
    forwarded: false,
    from: 'sender@example.com',
    hasAttachments: false,
    id: 'thread-undated',
    messageCount: 1,
    receivedAt: null,
    replied: false,
    snippet: 'Draft without timestamp',
    subject: 'Undated thread',
    unread: false,
  }
  const summary = asMailboxThread(undated)
  assert.equal(summary.lastMessageAt, null)
  assert.equal(queueDateLabel(null, 'en-GB'), '')
  assert.equal(queueDateLabel('not-a-date', 'en-GB'), '')

  const markup = renderToStaticMarkup(createElement(MailboxThreadList, {
    onSelect: () => undefined,
    threads: [summary],
  }))
  assert.doesNotMatch(markup, /<time\b/)
  assert.doesNotMatch(markup, /1970/)
})
