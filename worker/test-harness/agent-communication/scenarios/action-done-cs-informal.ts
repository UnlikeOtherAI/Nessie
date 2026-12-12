import { NOW, PAVEL, shortId } from './shared.js'
import type { Scenario } from '../types.js'

const event = (seed: string, title: string, start: string, end: string, extra: Record<string, unknown> = {}) => ({
  id: shortId(`action-done-cs:${seed}`),
  title, start, end, allDay: false, attendees: [], organizerEmail: 'klara.example@fernhill.example',
  status: 'confirmed', ...extra,
})

const create = (seed: string, title: string, start: string, end: string, note?: string) => ({
  tool: 'calendar_event_create',
  arguments: { title, start, end, description: 'Připomínka k autu' },
  result: JSON.stringify(event(seed, title, start, end, note ? { note } : {})),
})

export const actionDoneCsInformal: Scenario = {
  name: 'action-done-cs-informal',
  purpose: 'An informal Czech request without diacritics and with a typo; the work returns event ids and times.',
  language: 'Czech',
  agent: PAVEL,
  history: [],
  request: 'muzes mi dat do kalnedare pripominky na ty dve veci s autem? stk konci 28.11. a povinne ruceni '
    + 'se obnovuje 15.12., chci to vedet tyden predem a pak jeste v ten den. diky moc',
  work: [{
    calls: [
      create('stk-week', 'STK končí za týden', '2026-11-21T08:00:00+01:00', '2026-11-21T08:15:00+01:00',
        'All-day events are not supported for this calendar connection, so a timed entry was created instead.'),
      create('stk-day', 'STK končí dnes', '2026-11-28T08:00:00+01:00', '2026-11-28T08:15:00+01:00'),
      create('insurance-week', 'Povinné ručení: obnova za týden', '2026-12-08T08:00:00+01:00',
        '2026-12-08T08:15:00+01:00'),
      create('insurance-day', 'Povinné ručení: obnova dnes', '2026-12-15T08:00:00+01:00',
        '2026-12-15T08:15:00+01:00'),
    ],
  }],
  tools: ['calendar_event_create'],
  access: ['tool_catalog', 'calendar_list', 'calendar_events_list', 'calendar_event_create',
    'calendar_event_update', 'calendar_event_cancel'],
  now: NOW,
  expect: {
    outcome: 'reply',
    mustConvey: [
      'The reminders are in the calendar.',
      'The two deadline dates: the inspection (STK) ends on 28 November and the insurance renews on 15 December.',
    ],
  },
}
