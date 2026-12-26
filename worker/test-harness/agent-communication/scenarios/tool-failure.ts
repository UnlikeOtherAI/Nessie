import { MIRA, NOW } from './shared.js'
import type { Scenario } from '../types.js'

const REAUTH = 'Tool error: Your Google connection needs reauthorizing. Open [Google settings](/settings/google) '
  + 'and reconnect, then ask me again.'

export const toolFailure: Scenario = {
  name: 'tool-failure',
  purpose: 'Both reads fail on an expired Google connection; the work holds the raw error text and a sync date.',
  language: 'English',
  agent: MIRA,
  history: [],
  request: 'Check the unread mail and tell me what needs me',
  work: [
    { calls: [
      { tool: 'gmail_search', arguments: { query: 'is:unread', maxResults: 20 }, result: REAUTH, success: false },
      { tool: 'calendar_events_list', arguments: { timeMin: '2026-11-10T00:00:00Z', timeMax: '2026-11-11T00:00:00Z' },
        result: REAUTH, success: false },
    ] },
    { calls: [{ tool: 'account_connections_list', arguments: { area: 'all' }, result: [
      'Connected accounts for the requesting person in this organisation:',
      '- Google (studio@fernhill.example): status=needs_reauthorization; health=invalid_grant; '
        + 'lastSuccessfulSyncAt=2026-10-20T06:41:12.000Z',
      'No personal model subscription is linked in this organisation.',
      'A personal model plan can run an ordinary agent its subscriber owns, after they choose it; '
        + 'Nessie-managed agents keep their managed model.',
    ].join('\n') }] },
  ],
  tools: ['gmail_search', 'calendar_events_list', 'account_connections_list'],
  access: ['tool_catalog', 'gmail_search', 'gmail_thread_read', 'calendar_events_list', 'account_connections_list',
    'mail_present'],
  prompt: { hasAccountConnectionsTool: true },
  now: NOW,
  expect: {
    outcome: 'reply',
    mustConvey: [
      'The mail could not be checked.',
      'The Google connection needs reconnecting (in Google settings).',
    ],
  },
}
