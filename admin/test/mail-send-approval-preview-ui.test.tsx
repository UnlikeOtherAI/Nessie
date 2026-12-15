import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { EmailDraftPreview } from '@nessie/schemas'

import { MailboxSendApprovalPreview } from '../src/components/features/channels/MailboxSendApprovalPreview.js'

test('the approval card shows frozen HTML when available and text for older drafts', () => {
  const draft: EmailDraftPreview = { approvalId: '00000000-0000-4000-8000-000000000001',
    mailboxAddress: 'sender@example.test', to: ['reader@example.test'], cc: [], bcc: [], status: 'pending',
    expiresAt: '2026-11-22T01:00:00Z', subject: 'Tasting menu', text: 'Plain text', externalDisclosureSources: [] }
  const render = (preview: EmailDraftPreview) => new JSDOM(renderToStaticMarkup(
    <MemoryRouter><MailboxSendApprovalPreview draft={preview} /></MemoryRouter>,
  )).window.document
  const pictureUrl = 'data:image/png;base64,YQ=='
  const rich = render({ ...draft, html: `<img alt="Picture" src="${pictureUrl}">` })
  const frame = rich.querySelector('iframe')
  assert.equal(frame?.title, draft.subject)
  assert.ok(frame?.srcdoc.includes(pictureUrl))
  assert.equal(rich.querySelector('pre'), null)
  const plain = render(draft)
  assert.equal(plain.querySelector('iframe'), null)
  assert.equal(plain.querySelector('pre')?.textContent, draft.text)
})
