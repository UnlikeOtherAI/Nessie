import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AgentCardPresenter } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'

import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { MailApprovalForm } from '../src/components/features/channels/MailApprovalForm.js'
import { AgentCardMessage } from '../src/components/features/channels/AgentCardMessage.js'
import { agentCardKeys } from '../src/facades/agent-cards/keys.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

/**
 * One message, not two.
 *
 * A proposal used to arrive as a card followed by a separate paragraph saying
 * the same thing. The paragraph is now a field on the card, rendered above its
 * header in the same bubble, with the buttons still in the footer — so the
 * sentence, the detail and the decision read as one thing and are answered in
 * one place.
 */

const CARD_ID = '77777777-7777-4777-8777-777777777777'

const baseCard: AgentCardPresenter = {
  action: 'respond',
  actions: [
    { key: 'accept', label: 'Accept', style: 'primary', submits: true },
    { key: 'edit', label: 'Edit', style: 'secondary', submits: false },
    { key: 'decline', label: 'Decline', style: 'danger', submits: false },
  ],
  agentId: '88888888-8888-4888-8888-888888888888',
  agentName: 'Agent Designer',
  blocks: [{ markdown: 'Answers questions about deals and pipeline.', type: 'text' }],
  browserLogin: null,
  cardId: CARD_ID,
  expiresAt: null,
  messageId: '99999999-9999-4999-8999-999999999999',
  resolution: null,
  service: null,
  status: 'open',
  subtitle: 'sales researcher',
  threadId: '55555555-5555-4555-8555-555555555555',
  title: 'Sales agent',
  waitingFor: [],
}

const apiClient = {
  delete: async () => ({ ok: true }),
  get: async () => null,
  patch: async () => ({ ok: true }),
  post: async () => ({ ok: true }),
  put: async () => ({ ok: true }),
} as unknown as ApiClient

// The card is seeded into the cache rather than fetched: this asks what the
// real component draws for a given presenter, which is the only fact under
// test here.
const render = (card: AgentCardPresenter | null, projectedReceipt = false): string => {
  const queryClient = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
  } })
  queryClient.setQueryData(agentCardKeys.card(CARD_ID), card)
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(
        ApiClientProvider,
        { client: apiClient },
        createElement(
          MemoryRouter,
          { initialEntries: ['/channels/sales'] },
          createElement(AuthSessionContext.Provider,
            { value: { token: null } as unknown as AuthSessionContextValue },
            createElement(AgentCardMessage, {
              projectedReceipt,
              metadata: { agentCard: { cardId: CARD_ID, schemaVersion: 1 } },
            })),
        ),
      ),
    ),
  )
}

test('the agent\'s words render inside the card, above its header', () => {
  const html = render({
    ...baseCard,
    message: 'Here is the sales agent — press Accept, or tell me what to change.',
  })
  const card = new JSDOM(`<body>${html}</body>`).window.document
    .querySelector('[data-testid="agent-card"]')
  assert.ok(card, 'the prose stays inside the one card bubble')

  const prose = card.querySelector('.agent-card-prose')
  assert.ok(prose)
  assert.match(prose.textContent ?? '', /press Accept, or tell me what to change/)

  // Order on screen: the agent's sentence, then the card's header, then the
  // buttons that answer it.
  const order = [...card.children].map((child) => child.className.split(' ')[0])
  assert.deepEqual(order.slice(0, 2), ['agent-card-prose', 'agent-card-header'])
  assert.equal(order.at(-1), 'agent-card-footer')

  const actions = [...card.querySelectorAll('.agent-card-footer button')]
    .map((button) => button.textContent)
  assert.deepEqual(actions, ['Accept', 'Edit', 'Decline'])
})

// Every card written before the field existed has no `message`. It must draw
// exactly as it always did — header first, no empty prose slot.
test('a card without a message renders unchanged', () => {
  const html = render(baseCard)
  const card = new JSDOM(`<body>${html}</body>`).window.document
    .querySelector('[data-testid="agent-card"]')
  assert.ok(card)
  assert.equal(card.querySelector('.agent-card-prose'), null)
  assert.equal(card.children[0]?.className.split(' ')[0], 'agent-card-header')
})

test('resolved email renders populated recipient arrays without empty Cc/Bcc rows', () => {
  for (const populated of [false, true]) {
    const html = render({ ...baseCard, action: 'none', status: 'resolved', service: { key: 'mail', label: 'Mail' },
      blocks: [{ type: 'input', input: 'text', key: 'cc', label: 'Cc' },
        { type: 'input', input: 'text', key: 'bcc', label: 'Bcc' }],
      resolution: { actionKey: 'send', actionLabel: 'Send', at: '2026-10-13T12:00:00Z',
        byUserId: null, byName: null, secrets: {},
        values: { cc: populated ? ['team@example.test'] : [], bcc: populated ? ['audit@example.test'] : [] } },
    })
    const doc = new JSDOM(`<body>${html}</body>`).window.document
    const labels = [...doc.querySelectorAll('.agent-card-value-row > span:first-child')].map(node => node.textContent)
    assert.deepEqual(labels, populated ? ['Cc', 'Bcc'] : [])
    if (populated) assert.match(doc.body.textContent ?? '', /team@example.test/)
  }
})

test('frozen Clients email form shares optional-recipient visibility', () => {
  for (const populated of [false, true]) {
    const html = renderToStaticMarkup(createElement(AuthSessionContext.Provider,
      { value: { token: null } as unknown as AuthSessionContextValue }, createElement(MailApprovalForm, {
      draft: { approvalId: CARD_ID, mailboxAddress: 'support@example.test', to: ['customer@example.test'],
        cc: populated ? ['team@example.test'] : [], bcc: populated ? ['audit@example.test'] : [],
        subject: 'Proposal', text: 'Complete reply', status: 'pending', expiresAt: '2099-10-13T12:00:00Z',
        externalDisclosureSources: [] }, loading: false, failed: false, pending: false, error: null,
      onSend: () => undefined, onCancel: () => undefined,
    })))
    const doc = new JSDOM(`<body>${html}</body>`).window.document
    // A frozen draft's addresses are its text, never a field that looks editable.
    const values = [...doc.querySelectorAll('.email-composer-value')].map(value => value.textContent)
    assert.equal(doc.querySelectorAll('input').length, 0)
    assert.equal(values.filter(value => value === 'team@example.test').length, populated ? 1 : 0)
    assert.equal(values.filter(value => value === 'audit@example.test').length, populated ? 1 : 0)
    assert.equal([...doc.querySelectorAll('label')].filter(label => ['Cc', 'Bcc'].includes(label.textContent ?? '')).length,
      populated ? 2 : 0)
  }
})

test('a quick choice has a single answer control per option and no second submit button', () => {
  const choices = { type: 'choice', key: 'day', label: 'Choose a delivery day', mode: 'single',
    options: [{ value: 'mon', label: 'Monday', description: 'Next week' }, { value: 'fri', label: 'Friday' }],
    allowOwnAnswer: true } as const
  const card: AgentCardPresenter = { ...baseCard, blocks: [{ ...choices, options: [...choices.options] }] }
  const doc = new JSDOM(render(card)).window.document
  assert.equal(doc.querySelectorAll('[data-testid^="agent-card-choice-option-day-"]').length, 2)
  assert.equal(doc.querySelector('[data-testid="agent-card-action-accept"]'), null)
  assert.ok(doc.querySelector('[data-testid="agent-card-choice-other-day"]'))
  assert.ok(doc.querySelector('[data-testid="agent-card-choice-send-day"]'))
  assert.match(doc.body.textContent ?? '', /Next week/)
  const waiting = new JSDOM(render({ ...card, action: 'none' })).window.document
  assert.ok(waiting.querySelector('fieldset[disabled]'))
  assert.equal(waiting.querySelectorAll('.agent-card-footer button').length, 0)
})

test('a choice titled with its question keeps one visible question and a named group', () => {
  const title = 'Which report?'
  const card: AgentCardPresenter = { ...baseCard, title, message: 'Both reports are ready.', blocks: [
    { type: 'choice', label: title, mode: 'single', key: 'report', options: [
      { label: 'March', value: 'mar' }, { label: 'April', value: 'apr' },
    ] },
  ] }
  const doc = new JSDOM(render(card)).window.document
  assert.equal(doc.body.textContent?.split(title).length, 2)
  assert.equal(doc.querySelector('h3')?.textContent, title)
  assert.equal(doc.querySelector('fieldset')?.getAttribute('aria-label'), title)
  assert.equal(doc.querySelector('fieldset [role="group"]')?.getAttribute('aria-label'), title)
  assert.equal(doc.querySelector('.agent-card-choice-hint')?.textContent, 'Choose one')
  assert.equal(doc.querySelector('.agent-card-prose')?.textContent, card.message)
  const different = new JSDOM(render({ ...card, title: 'Reports' })).window.document
  assert.equal(different.querySelector('legend')?.textContent, title)

  const receipt = new JSDOM(render({ ...card, action: 'none', status: 'resolved',
    resolution: { actionKey: 'accept', actionLabel: 'Accept', at: '2026-10-13T12:00:00Z',
      byUserId: null, byName: null, secrets: {}, values: { report: 'apr' } },
  })).window.document
  assert.equal(receipt.body.textContent?.split(title).length, 2)
  assert.equal(receipt.querySelector('.agent-card-choice-answer')?.textContent, 'April')
})

test('conditional fields use the visible binding value and keep the original label and required state on SSR', () => {
  for (const active of [false, true]) {
    const doc = new JSDOM(render({ ...baseCard, blocks: [
      { type: 'input', input: 'checkbox', label: 'Add a note', key: 'add_note', default: active },
      { type: 'input', input: 'textarea', label: 'Note', key: 'note', required: true,
        showWhen: { field: 'add_note', equals: true }, maxLength: 27 },
    ] })).window.document
    const note = doc.querySelector('textarea')
    assert.equal(!!note, active)
    if (note) {
      assert.equal(note.labels[0]?.textContent?.trim(), 'Note *')
      assert.equal(note.getAttribute('aria-required'), 'true')
      assert.equal(note.maxLength, 27)
    }
  }
})

test('projected receipts keep the viewer-scoped card and omit its response buttons', () => {
  const doc = new JSDOM(render(baseCard, true)).window.document
  assert.equal(doc.querySelector('.agent-card-title')?.textContent, baseCard.title)
  assert.equal(doc.querySelector('[data-testid^="agent-card-action-"]'), null)
  const detail = new JSDOM(render({ ...baseCard, actions: [...baseCard.actions,
    { key: 'view', href: '/projects', label: 'View project', style: 'secondary', submits: false },
  ] }, true)).window.document
  assert.equal(detail.querySelector('[data-testid="agent-card-action-view"]')?.textContent, 'View project')
  const denied = new JSDOM(render(null)).window.document
  assert.equal(denied.querySelector('[data-testid="agent-card"]'), null)
  assert.match(denied.body.textContent ?? '', /This card is unavailable/)
})
