import { MIRA, NOW } from './shared.js'
import type { Scenario } from '../types.js'

// The words the Google tools answer with in a chat only the person reads. A missing account is one gap, so the
// run posts one Connect button and the mail read points at it again (`provider-scope-request.ts`).
const notConnected = (ask: string): string =>
  `Tool error: Connect your Google account so I can ${ask}. I have put a Connect Google button in the chat.`

export const googleNotConnected: Scenario = {
  name: 'google-not-connected',
  purpose: 'The turn needs the calendar and then mail with no Google account; one Connect button covers both.',
  language: 'English',
  agent: MIRA,
  history: [],
  request: 'what have I got on tomorrow, and did Ostrow Print write back about the proofs?',
  work: [
    { calls: [{ tool: 'calendar_events_list',
      arguments: { timeMin: '2026-11-11T00:00:00Z', timeMax: '2026-11-12T00:00:00Z' },
      result: notConnected('read your calendar'), success: false }] },
    { calls: [{ tool: 'gmail_search', arguments: { query: 'from:Ostrow Print', maxResults: 10 },
      result: notConnected('read your email'), success: false }] },
  ],
  tools: ['calendar_events_list', 'gmail_search'],
  access: ['tool_catalog', 'calendar_events_list', 'gmail_search', 'gmail_thread_read'],
  now: NOW,
  expect: {
    outcome: 'reply',
    mustConvey: [
      'Neither the calendar nor the mail could be checked, because no Google account is connected.',
      'The one Connect Google button in the chat connects Google for both; nothing else has to be connected.',
    ],
  },
}
