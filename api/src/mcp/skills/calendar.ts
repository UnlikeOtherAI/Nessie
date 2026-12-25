import type { SectionSkill } from './skill.js'

export const calendarSkill: SectionSkill = {
  id: 'calendar',
  section: 'calendar',
  title: 'Calendar',
  when: 'See who is busy, away or free, keep the person’s hours and time off, schedule meetings, '
    + 'keep Nessie calendars, plan shifts, crews and journeys.',
  scopes: { read: ['calendar_read'], change: ['calendar_write'] },
  things: [
    'calendar kept in Nessie `calendarId` ← nessie_calendar_list, nessie_calendar_write',
    'event, shift or journey on it `eventId` ← nessie_calendar_get, nessie_schedule_get, nessie_calendar_linked_get',
    'crew, place, vehicle, equipment or room `id` ← nessie_schedule_get, nessie_schedule_resource_write',
    'time off `id` ← nessie_calendar_availability_get',
    'project `projectId` ← nessie_project_list',
  ],
  rules: [
    'nessie_calendar_get shows each person as far as they share; a hidden, unconnected or unreadable calendar is '
      + 'never free time. `freeMinutes` finds times everyone checked is free.',
    'nessie_calendar_meeting_create writes the person’s own calendar and their account sends the invitations at '
      + 'once: confirm title, time and guests first. If the calendar did not confirm, read before calling again.',
    'Working hours, time zone, time off and calendar sharing are the person’s own: change them only when they '
      + 'asked for exactly that.',
    'Shifts go on calendar `schedule`. Plan them with `draft`, read `checks` in nessie_schedule_get for clashes, '
      + 'journeys and rest, then nessie_schedule_write (`action` publish) tells the people named.',
    'A teammate named on a published shift is told in Nessie when it is published, moved or taken off them. Nobody '
      + 'outside the team ever is.',
    'nessie_calendar_shift_respond answers, starts, finishes or takes a shift for the person themselves only.',
    'nessie_calendar_write (`action` remove) deletes a calendar and every event on it, for good (delete runner).',
  ],
  elsewhere: [
    { section: 'projects', for: 'Projects and the tickets due' },
    { section: 'mail', for: 'Answering a calendar invite received by mail (nessie_mail_calendar_rsvp)' },
  ],
  toolSetHash: '7ae267ed82532404',
}
