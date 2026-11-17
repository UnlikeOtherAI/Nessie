import assert from 'node:assert/strict'
import test from 'node:test'

import { describeGoogleFileWrite } from './google-file-approval.js'

test('a Google Doc write shows the exact text, open, on the card', () => {
  const text = `${'Long paragraph. '.repeat(400)}The last words.`
  const described = describeGoogleFileWrite('google_docs_append', { document: '1AbCdEfGhIjKlMnOp', text })
  assert.equal(described?.contentPreview, true)
  assert.equal(described?.headline, 'Add text to the end of a Google Doc')
  // The whole text, not a 200-character summary: the approval binds all of it.
  assert.ok(described?.inputSummary.endsWith('The last words.'))
  assert.equal(described?.inputSummary, `Document: 1AbCdEfGhIjKlMnOp\n\n${text}`)
})

test('a Sheet write shows every cell, row by row', () => {
  assert.deepEqual(describeGoogleFileWrite('google_sheets_append', {
    range: 'Leads!A:C', rows: [['Globex', 1200, true], ['Initech', '=B2*2', false]], spreadsheet: 'sheet-1234567890',
  }), {
    audience: 'Everyone who can open the spreadsheet will see them',
    contentPreview: true,
    headline: 'Add 2 rows to a Google Sheet',
    inputSummary: 'Spreadsheet: sheet-1234567890\nRange: Leads!A:C\n\nGlobex\t1200\ttrue\nInitech\t=B2*2\tfalse',
  })
  assert.equal(describeGoogleFileWrite('google_sheets_update', { range: 'B2:C2', rows: [['x', 'y']], spreadsheet: 's' })
    ?.headline, 'Replace the cells in B2:C2')
})

test('a new document names its title, and other tools keep their own card', () => {
  assert.equal(describeGoogleFileWrite('google_docs_create', { title: 'Notes' })?.inputSummary, 'Title: Notes\n\n(no text)')
  assert.equal(describeGoogleFileWrite('google_docs_read', {}), null)
  assert.equal(describeGoogleFileWrite('calendar_event_create', {}), null)
})
