import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { MailApprovalForm } from '../src/components/features/channels/MailApprovalForm.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import i18n from '../src/i18n/i18n.js'

test('a failed full-draft reread hides retained content and refuses Send while Cancel stays available', () => {
  const html = renderToStaticMarkup(createElement(AuthSessionContext.Provider,
    { value: { token: null } as unknown as AuthSessionContextValue }, createElement(MailApprovalForm, {
      draft: { approvalId: '55555555-5555-4555-8555-555555555555', mailboxAddress: 'support@example.test',
        to: ['customer@example.test'], cc: [], bcc: [], subject: 'Retained private subject',
        text: 'Retained private body', status: 'pending', expiresAt: '2099-10-13T12:00:00Z',
        externalDisclosureSources: [], attachments: [{ kind: 'file', id: '66666666-6666-4666-8666-666666666666',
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
  assert.doesNotMatch(html, /Retained private|retained-private|customer@example/)
  assert.equal(document.querySelector('[data-testid="comms-attachment-file"]'), null)
})
