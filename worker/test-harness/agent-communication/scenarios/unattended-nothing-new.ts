import { id, MIRA, NOW, shortId } from './shared.js'
import type { Scenario } from '../types.js'

const threadId = shortId('unattended:thread', 16)
const accountId = id('unattended:google-account')

export const unattendedNothingNew: Scenario = {
  name: 'unattended-nothing-new',
  purpose: 'An hourly saved watch finds only a routine receipt; the expected outcome is the quiet mark alone.',
  language: 'English',
  agent: MIRA,
  history: [],
  request: 'Hourly inbox watch: check the studio inbox for mail that arrived in the last hour. Post here only '
    + 'when something needs a person to reply or act; otherwise post nothing.',
  unattended: true,
  work: [{ calls: [{ tool: 'gmail_search', arguments: { query: 'newer_than:1h', maxResults: 20 }, result: [
    JSON.stringify([{ threadId, subject: 'Your receipt from Inkline Paper Co.', from: 'receipts@inkline.example',
      snippet: 'Thanks for your order #48213. Paid with card ending 4417.', date: '2026-11-10T08:51:44.000Z',
      unread: false, labels: ['CATEGORY_UPDATES'] }]),
    JSON.stringify({ mailPresentation: [{ accountId, mode: 'thread', threadId,
      reviewUrl: `/mail/${accountId}/threads/${threadId}` }] }),
  ].join('\n\n') }] }],
  tools: ['gmail_search'],
  access: ['tool_catalog', 'gmail_search', 'gmail_thread_read', 'mail_present'],
  now: NOW,
  expect: { outcome: 'quiet', mustConvey: [] },
}
