import assert from 'node:assert/strict'
import test from 'node:test'

import { describeProviderWrite } from './provider-write-approval.js'

test('a Google Doc write shows the exact text, open, on the card', () => {
  const text = `${'Long paragraph. '.repeat(400)}The last words.`
  const described = describeProviderWrite('google_docs_append', { document: '1AbCdEfGhIjKlMnOp', text })
  assert.equal(described?.contentPreview, true)
  assert.equal(described?.headline, 'Add text to the end of a Google Doc')
  // The whole text, not a 200-character summary: the approval binds all of it.
  assert.equal(described?.inputSummary, `Document: 1AbCdEfGhIjKlMnOp\n\n${text}`)
})

test('a Sheet write shows every cell, row by row', () => {
  assert.deepEqual(describeProviderWrite('google_sheets_append', {
    range: 'Leads!A:C', rows: [['Globex', 1200, true], ['Initech', '=B2*2', false]], spreadsheet: 'sheet-1234567890',
  }), {
    audience: 'Everyone who can open the spreadsheet will see them',
    contentPreview: true,
    headline: 'Add 2 rows to a Google Sheet',
    inputSummary: 'Spreadsheet: sheet-1234567890\nRange: Leads!A:C\n\nGlobex\t1200\ttrue\nInitech\t=B2*2\tfalse',
  })
  assert.equal(describeProviderWrite('google_sheets_update', { range: 'B2:C2', rows: [['x', 'y']], spreadsheet: 's' })
    ?.headline, 'Replace the cells in B2:C2')
})

test('Microsoft 365 writes use the same card: the whole message, every cell, the event in full', () => {
  const message = `${'A long Teams message. '.repeat(200)}Signed, Alex.`
  assert.deepEqual(describeProviderWrite('teams_chat_message_send', { chatId: 'chat-1', text: message }), {
    audience: 'The people in the chat will see it',
    contentPreview: true,
    headline: 'Send a Teams chat message as you',
    inputSummary: `Chat: chat-1\n\n${message}`,
  })
  assert.equal(describeProviderWrite('excel_range_update', {
    itemId: 'item-1', range: 'B2:C2', values: [[1300, 'won']], worksheet: 'Leads',
  })?.inputSummary, 'Workbook: item-1\nRange: Leads!B2:C2\n\n1300\twon')
  const event = describeProviderWrite('outlook_calendar_event_create', {
    attendees: ['jana@example.com'], description: 'Agenda attached.', end: { dateTime: '2026-11-20T10:30:00',
      timeZone: 'Europe/Prague' }, start: { dateTime: '2026-11-20T10:00:00', timeZone: 'Europe/Prague' },
    title: 'Pipeline review',
  })
  assert.equal(event?.headline, 'Create “Pipeline review” in Outlook')
  assert.equal(event?.audience, '1 guest will be emailed')
  assert.equal(event?.inputSummary, 'Title: Pipeline review\nStart: 2026-11-20T10:00:00 Europe/Prague\n'
    + 'End: 2026-11-20T10:30:00 Europe/Prague\nGuests: jana@example.com\n\nAgenda attached.')
})

test('a Slack post shows the whole message it will post as the person', () => {
  const message = `${'Spuštění je v pondělí. '.repeat(150)}Díky!`
  assert.deepEqual(describeProviderWrite('slack_message_post', { conversationId: 'C0LAUNCH', text: message }), {
    audience: 'Everyone in the conversation will see it',
    contentPreview: true,
    headline: 'Post a Slack message as you',
    inputSummary: `Conversation: C0LAUNCH\n\n${message}`,
  })
  assert.equal(describeProviderWrite('slack_message_post', { conversationId: 'C0LAUNCH', text: 'Ano', threadId: '1.2' })
    ?.inputSummary, 'Conversation: C0LAUNCH\nThread: 1.2\n\nAno')
})

test('a new document names its title, and other tools keep their own card', () => {
  assert.equal(describeProviderWrite('google_docs_create', { title: 'Notes' })?.inputSummary, 'Title: Notes\n\n(no text)')
  assert.equal(describeProviderWrite('google_docs_read', {}), null)
  assert.equal(describeProviderWrite('calendar_event_create', {}), null)
})
