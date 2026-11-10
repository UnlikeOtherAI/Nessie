import { MIRA, NOW, TEAM_ID } from './shared.js'
import type { Scenario } from '../types.js'

const browserSearch = {
  operations: [
    { kind: 'operation', id: 'browser_open', capabilityId: 'browser', summary: 'Open a website in a cloud browser tab.',
      schemaBytes: 1184, schemaTokens: 301, active: false },
    { kind: 'operation', id: 'browser_observe', capabilityId: 'browser',
      summary: 'Read the current page of an open browser tab.', schemaBytes: 962, schemaTokens: 244, active: false },
    { kind: 'operation', id: 'browser_act', capabilityId: 'browser',
      summary: 'Click, type or scroll in an open browser tab.', schemaBytes: 1530, schemaTokens: 388, active: false },
  ],
  matchCount: 3,
  nextCursor: null,
  advice: 'Load selected exact IDs together in operationIds; full descriptions and schemas appear after load. '
    + 'Search other terms if needed; these matches are not the whole capability.',
}

export const quickCapabilityQuestion: Scenario = {
  name: 'quick-capability-question',
  purpose: 'A casual yes/no question about a capability; the work holds ids, scopes and schema sizes.',
  language: 'English',
  agent: MIRA,
  history: [],
  request: 'can you access browser?',
  work: [{
    calls: [
      { tool: 'account_connections_list', arguments: { area: 'browser' }, result: [
        'Connected accounts for the requesting person in this organisation:',
        `- Browserbase: scope=team; status=active; teamId=${TEAM_ID}`,
      ].join('\n') },
      { tool: 'tool_catalog', arguments: { action: 'search', query: 'browser' },
        result: JSON.stringify(browserSearch) },
    ],
  }],
  tools: ['account_connections_list', 'tool_catalog', 'browser_open', 'browser_observe', 'browser_act'],
  access: ['tool_catalog', 'account_connections_list', 'browser_open', 'browser_observe', 'browser_act',
    'browser_login_request', 'web_search', 'web_fetch'],
  prompt: { hasAccountConnectionsTool: true },
  now: NOW,
  expect: {
    outcome: 'reply',
    mustConvey: [
      'Yes, it can use a browser.',
      'Sites that need a sign-in need access granted (a login) first.',
    ],
  },
}

