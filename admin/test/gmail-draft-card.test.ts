import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import {
  GmailDraftCardView,
  readGmailDraftCard,
} from '../src/components/features/channels/GmailDraftCard.js'
import {
  ScopeRequestCard,
  readGoogleScopeRequest,
  readMicrosoftScopeRequest,
} from '../src/components/features/channels/ScopeRequestCard.js'
import type { GmailDraftView } from '../src/facades/gmail/hooks.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()

const draft = (overrides: Partial<GmailDraftView> = {}): GmailDraftView => ({
  connectionId: 'connection-1',
  id: 'action-1',
  state: 'draft',
  revision: 1,
  contentFingerprint: 'fp-1',
  to: ['jana@example.com', 'tom@example.com'],
  cc: ['finance@example.com'],
  bcc: [],
  subject: 'Q3 numbers — draft for your review',
  body: 'Hi Jana,\n\nHere are the Q3 numbers.',
  attachments: [],
  editable: true,
  unsupportedReason: null,
  ...overrides,
})

const render = (props: Parameters<typeof GmailDraftCardView>[0]): string =>
  renderToStaticMarkup(createElement(GmailDraftCardView, props))

test('shows historical recipients, CC, subject and body without a second send UI', () => {
  const html = render({ data: draft() })
  assert.match(html, /jana@example\.com, tom@example\.com/)
  assert.match(html, /finance@example\.com/)
  assert.match(html, /Q3 numbers/)
  assert.match(html, /Here are the Q3 numbers\./)
  assert.doesNotMatch(html, /data-testid="gmail-draft-send"/)
  assert.doesNotMatch(html, /Discard/)
})

test('omits an address row that has no addresses', () => {
  // An empty "Bcc —" line is noise on every ordinary email.
  const html = render({ data: draft({ bcc: [] }) })
  assert.ok(!/>Bcc</.test(html))
})

test('a held send remains readable but has no second undo implementation', () => {
  const html = render({ data: draft({ state: 'sending' }) })
  assert.match(html, /Sending…/)
  assert.ok(!/data-testid="gmail-draft-send"/.test(html))
  assert.ok(!/data-testid="gmail-draft-undo"/.test(html))
})

test('a sent draft offers nothing to click', () => {
  const html = render({ data: draft({ state: 'sent' }) })
  assert.match(html, /Sent/)
  assert.ok(!/data-testid="gmail-draft-send"/.test(html))
  assert.ok(!/data-testid="gmail-draft-undo"/.test(html))
})

test('a discarded draft offers nothing to click', () => {
  const html = render({ data: draft({ state: 'discarded' }) })
  assert.match(html, /Discarded/)
  assert.ok(!/data-testid="gmail-draft-send"/.test(html))
})

test('attachments render as chips', () => {
  const html = render({
    data: draft({
      attachments: [{ filename: 'q3.pdf', mimeType: 'application/pdf', sizeBytes: 12 }],
    }),
  })
  assert.match(html, /q3\.pdf/)
})

test('a missing subject still reads as an email', () => {
  const html = render({ data: draft({ subject: '' }) })
  assert.match(html, /\(no subject\)/)
})

// ── metadata parsing: the card is server-authored, so anything else is ignored

test('only a well-formed gmail_draft card is rendered', () => {
  assert.deepEqual(
    readGmailDraftCard({ card: { kind: 'gmail_draft', draftActionId: 'a' } }),
    { draftActionId: 'a' },
  )
  assert.equal(readGmailDraftCard({ card: { kind: 'comms_connect' } }), null)
  assert.equal(readGmailDraftCard({ card: { kind: 'gmail_draft' } }), null)
  assert.equal(readGmailDraftCard({ card: 'nope' }), null)
  assert.equal(readGmailDraftCard(undefined), null)
})

test('a scope request only renders for a capability in the catalog', () => {
  // A card written before the remedy existed is a permission request.
  assert.deepEqual(
    readGoogleScopeRequest({
      card: { kind: 'google_scope_request', capabilityId: 'gmail.compose' },
    }),
    { capabilityId: 'gmail.compose', remedy: 'grant' },
  )
  assert.deepEqual(
    readGoogleScopeRequest({
      card: { kind: 'google_scope_request', capabilityId: 'gmail.read', remedy: 'connect' },
    }),
    { capabilityId: 'gmail.read', remedy: 'connect' },
  )
  assert.deepEqual(
    readGoogleScopeRequest({
      card: { kind: 'google_scope_request', capabilityId: 'gmail.read', remedy: 'reinstall' },
    }),
    { capabilityId: 'gmail.read', remedy: 'grant' },
  )
  // A capability id the client does not know is not rendered as a button for
  // something unnamed.
  assert.equal(
    readGoogleScopeRequest({
      card: { kind: 'google_scope_request', capabilityId: 'drive.everything', remedy: 'connect' },
    }),
    null,
  )
  assert.equal(readGoogleScopeRequest({ card: { kind: 'gmail_draft' } }), null)
})

const renderScopeCard = async (locale: string, card: Record<string, unknown>): Promise<string> => {
  const localeI18n = i18n.cloneInstance({ lng: locale })
  await localeI18n.changeLanguage(locale)
  // A static render cannot wait: the card's namespaces must be loaded before it,
  // or useTranslation suspends and the render throws.
  await localeI18n.loadNamespaces(['channels', 'settingsConnections'])
  return renderToStaticMarkup(createElement(
    MemoryRouter,
    null,
    createElement(
      I18nextProvider,
      { i18n: localeI18n },
      createElement(ScopeRequestCard, { metadata: { card } }),
    ),
  ))
}

test('a person with no Google account is asked to connect one, not to grant', async () => {
  const card = { kind: 'google_scope_request', capabilityId: 'gmail.read', remedy: 'connect' }
  const html = await renderScopeCard('en-GB', card)
  assert.match(html, /Google account needed/)
  assert.match(html, /Read your email/)
  assert.match(html, /href="\/settings\/google"[^>]*>Connect Google</)
  assert.doesNotMatch(html, /Permission needed|Manage Google services/)

  const czech = await renderScopeCard('cs', card)
  assert.match(czech, /Je potřeba účet Google/)
  assert.match(czech, />Připojit Google</)
})

test('a missing permission keeps the permission copy', async () => {
  const html = await renderScopeCard('en-GB', { kind: 'google_scope_request', capabilityId: 'gmail.read' })
  assert.match(html, /Permission needed/)
  assert.match(html, /href="\/settings\/google"[^>]*>Manage Google services</)
  assert.doesNotMatch(html, /Google account needed|Connect Google/)
})

test('a Microsoft request reads only its own catalog and opens the Microsoft 365 page', async () => {
  assert.deepEqual(
    readMicrosoftScopeRequest({ card: { kind: 'microsoft_scope_request', capabilityId: 'teams.chats.send' } }),
    { capabilityId: 'teams.chats.send', remedy: 'grant' },
  )
  // A Google card naming a Microsoft capability, or the reverse, draws nothing.
  assert.equal(
    readGoogleScopeRequest({ card: { kind: 'google_scope_request', capabilityId: 'teams.chats.send' } }), null)
  assert.equal(
    readMicrosoftScopeRequest({ card: { kind: 'microsoft_scope_request', capabilityId: 'gmail.read' } }), null)

  const grant = await renderScopeCard('en-GB',
    { kind: 'microsoft_scope_request', capabilityId: 'teams.chats.send', remedy: 'grant' })
  assert.match(grant, /Send chat messages/)
  assert.match(grant, /href="\/admin\/apps\/integrations\/microsoft-365"[^>]*>Manage Microsoft 365</)
  const connect = await renderScopeCard('en-GB',
    { kind: 'microsoft_scope_request', capabilityId: 'onedrive.read', remedy: 'connect' })
  assert.match(connect, /Microsoft account needed/)
  assert.match(connect, />Connect Microsoft</)
})
