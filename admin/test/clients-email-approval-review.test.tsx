import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { JSDOM } from 'jsdom'
import { ApprovalGate } from '../src/components/features/channels/ApprovalGate.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { ToastProvider } from '../src/providers/ToastProvider.js'
import { approvalKeys } from '../src/facades/approvals/keys.js'
import { userKeys } from '../src/facades/users/keys.js'
import { customerCommsKeys } from '../src/facades/comms/keys.js'
import i18n from '../src/i18n/i18n.js'
import { renderLoadedMarkup } from './support/render-loaded-markup.js'

const id = '11111111-1111-4111-8111-111111111111'
const endpointId = '22222222-2222-4222-8222-222222222222'
const conversationId = '33333333-3333-4333-8333-333333333333'
const resolverId = '44444444-4444-4444-8444-444444444444'
const api = {} as ApiClient
// The gate loads the email form when a request needs it, so each render is read once the form has arrived.
const render = async (provider: string | null, status = 'pending', failed = false,
  identity: 'exact' | 'previous' | 'failed' = 'exact', toolName = 'clients_reply') => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  client.setQueryData(approvalKeys.detail(id), { id: identity === 'previous' ? conversationId : id,
    status, toolName, agentId: null, resolverId: status === 'pending' ? null : resolverId,
    resolvedAt: status === 'pending' ? null : new Date(Date.now() - 5 * 60_000).toISOString(),
    context: { commsEndpointId: endpointId, commsConversationId: conversationId, headline: 'Review this reply', audience: 'PRIVATE AUDIENCE',
      boundaryReason: 'PRIVATE BOUNDARY', inputSummary: 'PRIVATE SUMMARY' } })
  if (identity === 'failed') client.getQueryCache().find({ queryKey: approvalKeys.detail(id) })!.setState({
    status: 'error', error: new Error('Approval access removed'), fetchStatus: 'idle',
  })
  client.setQueryData(userKeys.all, [{ id: resolverId, displayName: 'Ada Lovelace' }])
  client.setQueryData(customerCommsKeys.endpoints(), { endpoints: provider ? [{ id: endpointId, provider }] : [] })
  const draftKey = approvalKeys.mailSendDraft('clients_reply', id)
  client.setQueryData(draftKey, { approvalId: id, mailboxAddress: 'support@example.test',
    to: ['customer@example.test'], cc: [], bcc: [], subject: 'Exact reviewed subject', text: 'Exact reviewed body',
    status: 'pending', expiresAt: '2099-10-13T12:00:00Z', externalDisclosureSources: [] })
  if (failed) client.getQueryCache().find({ queryKey: draftKey })!.setState({
    status: 'error', error: new Error('Access removed'), fetchStatus: 'idle',
  })
  try {
    const html = await renderLoadedMarkup(createElement(QueryClientProvider, { client },
      createElement(ApiClientProvider, { client: api }, createElement(MemoryRouter, null,
        createElement(AuthSessionContext.Provider, { value: { token: null } as unknown as AuthSessionContextValue },
          createElement(ToastProvider, null, createElement(ApprovalGate, {
            metadata: { approvalGate: { action: 'tool.invoke', approvalId: id, status: 'pending',
              toolName } }, messageContent: createElement('p', null, 'PREAMBLE clients_reply'),
          })))))))
    return new JSDOM(`<body>${html}</body>`).window.document
  } finally { client.clear() }
}
const button = (document: Document, label: string) => [...document.querySelectorAll('button')]
  .find(node => node.textContent === label)

test('a pending email uses one quiet frozen review without technical prose', async () => {
  const pending = await render('email')
  assert.doesNotMatch(pending.body.textContent ?? '', /PREAMBLE|clients_reply/)
  const forms = pending.querySelectorAll('[data-testid="mail-draft-form"]')
  assert.equal(forms.length, 1)
  const review = forms[0]!
  assert.match(review.textContent ?? '', /Exact reviewed subject/)
  assert.match(review.textContent ?? '', /Exact reviewed body/)
  assert.equal(review.querySelector('textarea, [contenteditable="true"]'), null)
  assert.ok(button(pending, i18n.t('sender.openConversation', { ns: 'comms' })))
  assert.equal(button(pending, i18n.t('compose.send', { ns: 'mailConnections' }))?.disabled, false)
})

test('an answered email keeps a card that says what was decided, by whom and when', async () => {
  for (const toolName of ['clients_reply', 'email_send']) {
    for (const [status, label, decision] of [
      ['rejected', 'Rejected', /Rejected by Ada Lovelace · 5/], ['approved', 'Action approved', /Approved by Ada Lovelace · 5/],
    ] as const) {
      const answered = await render('email', status, false, 'exact', toolName)
      const card = answered.querySelector('[data-testid="approval-gate"]')
      assert.ok(card, `${toolName} ${status} keeps its card`)
      assert.match(card.textContent ?? '', new RegExp(label))
      assert.match(card.textContent ?? '', /Review this reply/)
      assert.match(card.querySelector('[data-testid="approval-gate-decision"]')?.textContent ?? '', decision)
      // The question is over: no form, no answer buttons, no technical prose and nothing from the draft.
      assert.equal(answered.querySelector('[data-testid="mail-draft-form"]'), null)
      assert.equal(answered.querySelector('[data-testid="approval-gate-approve"]'), null)
      assert.equal(answered.querySelector('[data-testid="approval-gate-cancel"]'), null)
      assert.doesNotMatch(answered.body.textContent ?? '',
        /PREAMBLE|clients_reply|email_send|PRIVATE|Exact reviewed|customer@example/)
    }
  }
  assert.ok(button(await render('email', 'rejected'), i18n.t('sender.openConversation', { ns: 'comms' })))
  const expired = await render('email', 'expired')
  assert.match(expired.querySelector('[data-testid="approval-gate"]')?.textContent ?? '', /Expired/)
  assert.equal(expired.querySelector('[data-testid="approval-gate-decision"]'), null)
})

test('failed email preview remains quiet and hides retained data while Cancel and source remain usable', async () => {
  const document = await render('email', 'pending', true)
  assert.doesNotMatch(document.body.textContent ?? '', /PREAMBLE|clients_reply|Exact reviewed|customer@example/)
  assert.equal(button(document, i18n.t('compose.send', { ns: 'mailConnections' }))?.disabled, true)
  assert.equal(button(document, i18n.t('cancel', { ns: 'common' }))?.disabled, false)
  assert.ok(button(document, i18n.t('sender.openConversation', { ns: 'comms' })))
})

test('non-email Clients retain generic approval; unknown provider refuses approval without exposing raw prose', async () => {
  const other = await render('facebook')
  assert.match(other.body.textContent ?? '', /PREAMBLE clients_reply/)
  assert.ok(other.querySelector('[data-testid="approval-gate"]'))
  assert.equal(other.querySelector('textarea'), null)
  assert.equal(other.querySelector<HTMLButtonElement>('[data-testid="approval-gate-approve"]')?.disabled, false)
  // One primary button named for the action, one Cancel, and no Approve | Reject choice.
  assert.equal(other.querySelector('[data-testid="approval-gate-approve"]')?.textContent, 'Approve')
  assert.equal(other.querySelector('[data-testid="approval-gate-cancel"]')?.textContent, 'Cancel')
  assert.equal(other.querySelector('[role="radiogroup"]'), null)
  assert.match((await render('facebook', 'rejected')).body.textContent ?? '', /PREAMBLE clients_reply/)
  const unknown = await render(null)
  assert.doesNotMatch(unknown.body.textContent ?? '', /PREAMBLE|clients_reply/)
  assert.equal(unknown.querySelector('textarea'), null)
  assert.equal(button(unknown, i18n.t('compose.send', { ns: 'mailConnections' })), undefined)
  assert.equal(unknown.querySelector<HTMLButtonElement>('[data-testid="approval-gate-approve"]')?.disabled, true)
})

test('a previous or failed approval read cannot paint retained private context or open its source', async () => {
  for (const identity of ['previous', 'failed'] as const) {
    const document = await render('email', 'pending', false, identity)
    assert.doesNotMatch(document.body.textContent ?? '', /PRIVATE|Exact reviewed|customer@example|PREAMBLE/)
    assert.equal(document.querySelector('textarea'), null)
    assert.equal(button(document, i18n.t('sender.openConversation', { ns: 'comms' })), undefined)
    assert.equal(button(document, i18n.t('compose.send', { ns: 'mailConnections' })), undefined)
  }
})
