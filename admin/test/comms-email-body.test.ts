import assert from 'node:assert/strict'
import test from 'node:test'

import { commsEmailPlainText, isCommsEmailHtml } from '../src/components/features/comms/comms-email-body.js'

test('isCommsEmailHtml detects stored HTML emails without confusing plain text', () => {
  assert.equal(isCommsEmailHtml('<style type="text/x-nessie-email">body{color:red}</style><p>Hello</p>'), true)
  assert.equal(isCommsEmailHtml('<table style="width:700px;border:0"><tr><td>Notice</td></tr></table>'), true)
  assert.equal(isCommsEmailHtml('Update? Your ticket is #42 <support@nessie.works>'), false)
})

test('commsEmailPlainText extracts readable prose from stored HTML email payloads', () => {
  const stored = '<style type="text/x-nessie-email">body{margin:0}</style>'
    + '<table style="width:700px;border:0"><tr><td><p>IARC Live Rating Notice</p><p>Fermentea &amp; Co</p></td></tr></table>'
  const text = commsEmailPlainText(stored)
  assert.equal(text.includes('<style'), false)
  assert.equal(text.includes('<table'), false)
  assert.match(text, /IARC Live Rating Notice/)
  assert.match(text, /Fermentea & Co/)
})
