import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { CommsConversationDetail, CommsMessage } from '@nessie/schemas'
import { CommsMessageGroup } from '../src/components/features/comms/CommsMessageGroup.js'
import { AuthSessionContext } from '../src/providers/auth-session-context.js'
import { projectCommsHumanDisplay } from '../src/components/features/comms/message-display.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

await initializeLocalization()
const AUTHOR = '82000000-0000-4000-8000-000000000001'
const conversation = { provider: 'email', customerLabel: 'Customer name', customerSeed: 'customer',
  pictureUrl: null, streams: [], permissions: { canUpdateState: true },
} as unknown as CommsConversationDetail['conversation']
const message = (patch: Partial<CommsMessage> = {}): CommsMessage => ({
  id: '82000000-0000-4000-8000-000000000002', streamId: null, kind: 'outbound', body: 'Retained human words.',
  occurredAt: '2026-10-15T09:00:00Z', authorLabel: null, authorUserId: AUTHOR, authorKind: 'person',
  deliveryState: null, replyDisposition: null, deliveredAt: null, readAt: null, attachments: [],
  deletedByCustomer: false, deliveryErrorCode: null, ...patch,
})
const renderMessages = (messages: CommsMessage[], readOnly = false) => renderToStaticMarkup(
  createElement(I18nextProvider, { i18n: i18n.cloneInstance({ lng: 'en-GB' }) },
    createElement(AuthSessionContext.Provider, { value: { token: 'fixture-token' } as never },
      createElement(CommsMessageGroup, { conversation, messages,
        onDisposition: () => {}, readOnly }))),
)
const render = (patch: Partial<CommsMessage>, readOnly = false) => renderMessages([message(patch)], readOnly)

test('older named first row renders neutral when the loaded same-human group contains a current null', () => {
  const older = message({ authorLabel: 'Copied older human', body: 'Older retained words.' })
  const current = message({ id: '82000000-0000-4000-8000-000000000003', body: 'Current retained words.' })
  for (const readOnly of [false, true]) {
    const html = renderMessages(projectCommsHumanDisplay([older, current]), readOnly)
    assert.match(html, /Unknown sender/)
    assert.match(html, /<span>N<\/span>/)
    assert.doesNotMatch(html, /Copied older human|<span>CO<\/span>/)
    assert.match(html, /Older retained words\./)
    assert.match(html, /Current retained words\./)
    assert.equal(older.authorLabel, 'Copied older human')
  }
})

test('null human text stays Unknown sender while its shared avatar uses neutral raw-null initials', () => {
  for (const readOnly of [false, true]) {
    const html = render({}, readOnly)
    assert.match(html, /Unknown sender/)
    assert.match(html, /<span>N<\/span>/)
    assert.doesNotMatch(html, /<span>US<\/span>|<img\b/)
    assert.match(html, /Retained human words\./)
    assert.match(html, /data-author-kind="person"/)
  }
})

test('named human and local display keep their initials rather than the null-author tile', () => {
  for (const [name, initials] of [['Žofie Černá 🍵', 'ŽČ'], ['李明', '李'], ['Local author', 'LA']] as const) {
    const html = render({ authorLabel: name })
    assert.ok(html.includes(name), name)
    assert.ok(html.includes(`<span>${initials}</span>`), initials)
    assert.doesNotMatch(html, /Unknown sender/)
  }
})

test('customer, provider, agent and note presentation remain distinct', () => {
  const customer = render({ kind: 'inbound', authorKind: 'customer', authorUserId: null, authorLabel: null })
  assert.match(customer, /Customer name/)
  assert.doesNotMatch(customer, /Unknown sender/)
  const provider = render({ authorKind: 'provider', authorUserId: null, authorLabel: 'Ignored provider snapshot' })
  assert.match(provider, /Sent from/)
  assert.doesNotMatch(provider, /Ignored provider snapshot/)
  const agent = render({ authorKind: 'agent', authorUserId: null, authorLabel: 'Juno' })
  assert.match(agent, /Juno/)
  assert.match(agent, />Agent</)
  const note = render({ kind: 'note' })
  assert.match(note, /Internal note.*Unknown sender/)
  assert.doesNotMatch(note, /<img\b|<span>N<\/span>/)
})
