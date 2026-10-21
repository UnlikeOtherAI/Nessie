import assert from 'node:assert/strict'
import test from 'node:test'
import { emailHtmlDocument } from '../src/components/features/mailbox/email-html-document.js'

test('the isolated mail document activates only filtered styles and fences scripts and remote content', () => {
  const body = '<style type="text/x-nessie-email">.brand{color:navy}</style><p>Mail</p>'
  const renderId = '17000000-0000-4000-8000-000000000001'
  const document = emailHtmlDocument(body, false, renderId)
  assert.match(document, /type="text\/css"/)
  assert.match(document, /script-src 'none'/)
  assert.match(document, /img-src 'none'/)
  assert.match(document, /form-action 'none'/)
  assert.match(document, /height: auto !important; overflow: hidden !important/)
  assert.match(emailHtmlDocument(body, true, renderId), /img-src https: http: blob:/)
  assert.ok(document.includes(`data-nessie-email-render="${renderId}"`))
})
