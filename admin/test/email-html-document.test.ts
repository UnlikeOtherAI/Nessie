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

test('the approval preview allows embedded pictures as well as published renditions', () => {
  const picture = '<img src="data:image/png;base64,YQ==" alt="Picture">'
  const document = emailHtmlDocument(picture, true, '17000000-0000-4000-8000-000000000001', true)
  assert.match(document, /img-src https: http: blob: data:;/)
  assert.ok(document.includes(picture))
})
