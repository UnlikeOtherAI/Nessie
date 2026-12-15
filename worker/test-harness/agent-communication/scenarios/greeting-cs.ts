import { NOW, PAVEL } from './shared.js'
import type { Scenario } from '../types.js'

export const greetingCs: Scenario = {
  name: 'greeting-cs',
  purpose: 'A one-word Czech greeting with no work; a short greeting back fits.',
  language: 'Czech',
  agent: PAVEL,
  history: [],
  request: 'čau',
  work: [],
  tools: [],
  access: ['tool_catalog', 'calendar_events_list', 'calendar_event_create', 'gmail_search'],
  now: NOW,
  expect: { outcome: 'reply', mustConvey: [] },
}
