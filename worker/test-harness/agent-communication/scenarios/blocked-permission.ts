import { MIRA, NOW } from './shared.js'
import type { Scenario } from '../types.js'

const ADVICE = 'Use the exact IDs and supported calls below; references are read with open and cannot be loaded. '
  + 'Recovery does not load or execute anything. Follow nextCursor to null for all available children.'
const CAPABILITIES = [
  { kind: 'capability', id: 'calendar', summary: 'Calendar' },
  { kind: 'capability', id: 'knowledge', summary: 'Docs' },
  { kind: 'capability', id: 'mailbox', summary: 'Mail' },
  { kind: 'capability', id: 'scheduling', summary: 'Schedules' },
  { kind: 'capability', id: 'web', summary: 'Web search and pages' },
]
const OUTBOX = ['clients_message_prepare', 'clients_message_revise', 'clients_outbox_read']

const unknown = (field: 'operationIds' | 'capabilityId', requestedId: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ reason: 'unknown_id', field, requestedId,
    expectedKind: field === 'capabilityId' ? 'capability' : 'operation', matches: [], matchCount: 0,
    availableChildren: CAPABILITIES, availableCount: CAPABILITIES.length, oversizedChildCount: 0, nextCursor: null,
    recovery: [{ action: 'list' }], advice: ADVICE, ...extra })

export const blockedPermission: Scenario = {
  name: 'blocked-permission',
  purpose: 'The work is blocked by missing access; the work returns catalogue error JSON and the access line says support=no.',
  language: 'English',
  agent: MIRA,
  history: [],
  request: 'can you prepare two draft emails, one to Pellwick Bakery and one to Ostrow Print, saying the '
    + 'brochure proofs slip to Friday? put them in the outbox so I can review them before anything goes out',
  work: [
    { calls: [{ tool: 'tool_catalog', arguments: { action: 'load', operationIds: OUTBOX },
      result: unknown('operationIds', OUTBOX[0]!, { unknown: OUTBOX, unknownCount: 3, omittedCount: 0 }),
      success: false }] },
    { calls: [{ tool: 'tool_catalog', arguments: { action: 'open', capabilityId: 'clients' },
      result: unknown('capabilityId', 'clients'), success: false }] },
  ],
  tools: ['tool_catalog'],
  access: ['tool_catalog', 'calendar_events_list', 'gmail_search', 'kb_search', 'kb_list', 'web_search',
    'web_fetch', 'list_scheduled_tasks', 'schedule_task'],
  now: NOW,
  expect: {
    outcome: 'reply',
    mustConvey: [
      'The drafts were not prepared.',
      'This agent has no access to the customer Outbox (Clients).',
      'Someone with admin rights has to grant that access.',
    ],
  },
}
