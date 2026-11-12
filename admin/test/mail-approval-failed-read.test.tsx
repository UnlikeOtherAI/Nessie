import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { MailApprovalForm } from '../src/components/features/channels/MailApprovalForm.js'
import { MailDraftForm } from '../src/components/features/channels/MailDraftForm.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import i18n from '../src/i18n/i18n.js'

test('a failed full-draft reread hides retained content and refuses Send while Cancel stays available', () => {
  const html = renderToStaticMarkup(createElement(AuthSessionContext.Provider,
    { value: { token: null } as unknown as AuthSessionContextValue }, createElement(MailApprovalForm, {
      draft: { approvalId: '55555555-5555-4555-8555-555555555555', mailboxAddress: 'support@example.test',
        to: ['customer@example.test'], cc: [], bcc: [], subject: 'Retained private subject',
        text: 'Retained private body', status: 'pending', expiresAt: '2099-10-13T12:00:00Z',
        externalDisclosureSources: [], replyReference: { occurredAt: '2026-10-13T12:00:00Z', coveredCount: 1 },
        coveredEmails: [{ id: '77777777-7777-4777-8777-777777777777',
          conversationId: '88888888-8888-4888-8888-888888888888', subject: 'Retained selected subject',
          occurredAt: '2026-10-13T12:00:00Z', replyTarget: true }],
        attachments: [{ kind: 'file', id: '66666666-6666-4666-8666-666666666666',
          name: 'retained-private.txt', contentType: 'text/plain', sizeBytes: '8', downloadUrl: '/api/attachments/file',
          thumbnailUrl: null, width: null, height: null, fetch: null }] },
      loading: false, failed: true, pending: false, error: null,
      onSend: () => undefined, onCancel: () => undefined,
    })))
  const document = new JSDOM(`<body>${html}</body>`).window.document
  const button = (label: string) => [...document.querySelectorAll('button')].find(node => node.textContent === label)
  const send = button(i18n.t('compose.send', { ns: 'mailConnections' }))
  const cancel = button(i18n.t('cancel', { ns: 'common' }))
  assert.ok(send, 'The real localized Send control exists')
  assert.ok(cancel, 'The real localized Cancel control exists')
  assert.equal(send.disabled, true)
  assert.equal(cancel.disabled, false)
  assert.match(document.body.textContent ?? '', /The complete email can no longer be read/)
  assert.doesNotMatch(html, /Retained private|Retained selected|retained-private|customer@example/)
  assert.equal(document.querySelector('details'), null, 'A failed reread hides the retained selected-email context')
  assert.equal(document.querySelector('[data-testid="comms-attachment-file"]'), null)
})

test('shared editable email review cannot send during a reread or after its access fails', () => {
  for (const state of [{ loading: true, failed: false }, { loading: false, failed: true }]) {
    const html = renderToStaticMarkup(createElement(MailDraftForm, {
      draft: { mailboxAddress: 'support@example.test', to: ['customer@example.test'],
        subject: 'Retained editable subject', text: 'Retained editable body' },
      ...state, pending: false, error: null, showHeading: false,
      onSend: () => undefined, onCancel: () => undefined, onBodyChange: () => undefined,
      attachments: createElement('span', null, 'Retained editable attachment'),
      replyContext: createElement('p', null, 'Retained editable reply context'),
    }))
    const document = new JSDOM(`<body>${html}</body>`).window.document
    const buttons = [...document.querySelectorAll('button')]
    const send = buttons.find(node => node.textContent === i18n.t('compose.send', { ns: 'mailConnections' }))
    const cancel = buttons.find(node => node.textContent === i18n.t('cancel', { ns: 'common' }))
    assert.ok(send)
    assert.ok(cancel)
    assert.equal(send.disabled, true)
    assert.equal(cancel.disabled, false)
    assert.equal(document.querySelector('h3'), null, 'The owning dialog supplies the only heading')
    if (state.failed) assert.doesNotMatch(html, /Retained editable|customer@example/)
    if (state.loading) {
      assert.ok(document.querySelector('.admin-markdown-editor[data-disabled="true"]'),
        'The body editor waits while the draft is reread')
      assert.match(html, /Retained editable reply context/,
        'A pending reread keeps previously authorized context visible')
    }
  }
})

test('a successful frozen reread retains selected subjects and one reply target without enabling edits', () => {
  const html = renderToStaticMarkup(createElement(AuthSessionContext.Provider,
    { value: { token: null } as unknown as AuthSessionContextValue }, createElement(MailApprovalForm, {
      draft: { approvalId: '55555555-5555-4555-8555-555555555555', mailboxAddress: 'support@example.test',
        to: ['customer@example.test'], cc: [], bcc: [], subject: 'Reviewed subject', text: 'Reviewed body',
        status: 'pending', expiresAt: '2099-10-13T12:00:00Z', externalDisclosureSources: [],
        replyReference: { occurredAt: '2026-10-13T12:00:00Z', coveredCount: 1 },
        coveredEmails: [{ id: '77777777-7777-4777-8777-777777777777',
          conversationId: '88888888-8888-4888-8888-888888888888', subject: 'Reviewed selected subject',
          occurredAt: '2026-10-13T12:00:00Z', replyTarget: true }] },
      loading: false, failed: false, pending: false, error: null, showHeading: false,
      onSend: () => undefined, onCancel: () => undefined,
    })))
  const document = new JSDOM(`<body>${html}</body>`).window.document
  assert.equal(document.querySelectorAll('details li').length, 1)
  assert.match(document.querySelector('details li')?.textContent ?? '', /Reviewed selected subject/)
  assert.equal(document.querySelector('textarea, input, .admin-markdown-editor'), null, 'The frozen body stays read-only')
  assert.equal(document.querySelector('[role="document"]')?.textContent, 'Reviewed body')
  assert.equal(document.querySelector('h3'), null, 'The owning dialog supplies the only heading')
})
