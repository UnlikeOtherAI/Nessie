import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const CALENDAR_LIST_TOOL_ID = 'calendar_list'
export const CALENDAR_EVENTS_LIST_TOOL_ID = 'calendar_events_list'
export const CALENDAR_FREEBUSY_TOOL_ID = 'calendar_freebusy'
export const CALENDAR_EVENT_CREATE_TOOL_ID = 'calendar_event_create'
export const CALENDAR_EVENT_UPDATE_TOOL_ID = 'calendar_event_update'
export const CALENDAR_EVENT_CANCEL_TOOL_ID = 'calendar_event_cancel'
export const CALENDAR_EVENT_RESPOND_TOOL_ID = 'calendar_event_respond'

export const googleAddressArray = (description: string) => ({
  type: 'array' as const,
  items: { type: 'string' as const },
  description,
})

export const GOOGLE_CALENDAR_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: CALENDAR_LIST_TOOL_ID,
    calendarRead: true,
    googleCapability: 'calendar.read',
    category: 'email-calendar',
    summary: "List the requesting person's calendars.",
    label: 'List Calendars',
    requiresExplicitGrant: true,
    safe: true,
    description: 'List the calendars the requesting person can see.',
    parameters: { type: 'object', properties: {} },
  },
  {
    id: CALENDAR_EVENTS_LIST_TOOL_ID,
    calendarRead: true,
    googleCapability: 'calendar.read',
    category: 'email-calendar',
    summary: "Read events from the requesting person's calendar, or the team's week.",
    label: 'Read Calendar',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'List calendar events in a time range, with title, time, location and '
      + 'attendees. With scope "team": the selected team’s shared week, read as '
      + 'the person asking sees it on the Calendar page — each teammate’s '
      + 'calendar as far as that teammate shows the team (everything, only busy '
      + 'blocks, or nothing), the asker’s own in full, the calendars kept in '
      + 'Nessie with their shifts and journeys, and the team’s dated tickets the '
      + 'asker can see. A busy block is all you know of it. Give timeMin and '
      + 'timeMax, at most 42 days apart. Each person also carries '
      + 'their working hours and time off. With scope "team", people narrows '
      + 'the read to those teammates (user ids from the answer’s roster), and '
      + 'freeMinutes adds freeTime: when everyone read is working and free for '
      + 'that long. People listed there as unknown could not be checked; never '
      + 'treat them as free.',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['mine', 'team'],
          description: 'mine (the default): the asker’s own calendar. team: the team’s shared week.',
        },
        calendarId: { type: 'string', description: 'Calendar id; defaults to primary.' },
        timeMin: { type: 'string', description: 'ISO 8601 start of the range.' },
        timeMax: { type: 'string', description: 'ISO 8601 end of the range.' },
        query: { type: 'string', description: 'Free-text search within events.' },
        people: {
          type: 'array',
          items: { type: 'string' },
          description: 'Team scope only: user ids from the roster, to read only those teammates.',
        },
        freeMinutes: {
          type: 'integer',
          description: 'Team scope only: also answer when everyone read is free together for this many minutes.',
        },
      },
    },
  },
  {
    id: CALENDAR_FREEBUSY_TOOL_ID,
    googleCapability: 'calendar.freebusy',
    category: 'email-calendar',
    summary: 'Find when people are free.',
    label: 'Check Availability',
    requiresExplicitGrant: true,
    safe: true,
    description:
      'Return busy blocks for the requesting person and any other addresses '
      + 'given, so a meeting time can be proposed. Returns times only — never '
      + 'event titles, guests or notes.',
    parameters: {
      type: 'object',
      properties: {
        timeMin: { type: 'string', description: 'ISO 8601 start of the range.' },
        timeMax: { type: 'string', description: 'ISO 8601 end of the range.' },
        attendees: googleAddressArray('Other people whose availability to check.'),
      },
      required: ['timeMin', 'timeMax'],
    },
  },
  {
    id: CALENDAR_EVENT_CREATE_TOOL_ID,
    googleCapability: 'calendar.write',
    category: 'email-calendar',
    summary: 'Create a calendar event, optionally with a Google Meet link.',
    label: 'Create Event',
    requiresExplicitGrant: true,
    // Inviting guests sends mail on the person's behalf, so the same gate
    // applies; the handler drops it when there are no attendees.
    requiresApproval: true,
    safe: false,
    description:
      'Create an event on the requesting person’s calendar. Set addMeet to '
      + 'attach a Google Meet link. Inviting attendees emails them, so the '
      + 'person is asked to approve first.',
    parameters: {
      type: 'object',
      properties: {
        calendarId: { type: 'string', description: 'Calendar id; defaults to primary.' },
        title: { type: 'string', description: 'Event title.' },
        start: { type: 'string', description: 'ISO 8601 start time.' },
        end: { type: 'string', description: 'ISO 8601 end time.' },
        description: { type: 'string', description: 'Event description.' },
        location: { type: 'string', description: 'Event location.' },
        attendees: googleAddressArray('Guest email addresses to invite.'),
        addMeet: {
          type: 'boolean',
          description: 'Attach a Google Meet link to the event.',
        },
      },
      required: ['title', 'start', 'end'],
    },
  },
  {
    id: CALENDAR_EVENT_UPDATE_TOOL_ID,
    googleCapability: 'calendar.write',
    category: 'email-calendar',
    summary: 'Change an existing calendar event.',
    label: 'Update Event',
    requiresExplicitGrant: true,
    requiresApproval: true,
    safe: false,
    description:
      'Change the time, title, description or guests of an existing event. '
      + 'Guests are notified, including those already on the event, so the '
      + 'person is asked to approve first. A change that names no guests, to an event '
      + 'with none, goes through at once.',
    parameters: {
      type: 'object',
      properties: {
        calendarId: { type: 'string', description: 'Calendar id; defaults to primary.' },
        eventId: { type: 'string', description: 'The event to change.' },
        title: { type: 'string', description: 'New title.' },
        start: { type: 'string', description: 'New ISO 8601 start time.' },
        end: { type: 'string', description: 'New ISO 8601 end time.' },
        description: { type: 'string', description: 'New description.' },
        location: { type: 'string', description: 'New location.' },
        attendees: googleAddressArray('Replacement guest list.'),
      },
      required: ['eventId'],
    },
  },
  {
    id: CALENDAR_EVENT_CANCEL_TOOL_ID,
    googleCapability: 'calendar.write',
    category: 'email-calendar',
    summary: 'Cancel a calendar event.',
    label: 'Cancel Event',
    requiresExplicitGrant: true,
    requiresApproval: true,
    safe: false,
    description:
      'Cancel an event. Guests are notified, so the person is asked to approve '
      + 'first.',
    parameters: {
      type: 'object',
      properties: {
        calendarId: { type: 'string', description: 'Calendar id; defaults to primary.' },
        eventId: { type: 'string', description: 'The event to cancel.' },
      },
      required: ['eventId'],
    },
  },
  {
    id: CALENDAR_EVENT_RESPOND_TOOL_ID,
    googleCapability: 'calendar.write',
    category: 'email-calendar',
    summary: 'Accept, decline or tentatively answer an invitation.',
    label: 'Respond to Invite',
    requiresExplicitGrant: true,
    safe: false,
    description:
      'Answer an invitation on the requesting person’s behalf. The organiser is '
      + 'notified, as they would be if the person clicked it themselves.',
    parameters: {
      type: 'object',
      properties: {
        calendarId: { type: 'string', description: 'Calendar id; defaults to primary.' },
        eventId: { type: 'string', description: 'The event being answered.' },
        response: {
          type: 'string',
          enum: ['accepted', 'declined', 'tentative'],
          description: 'The answer to send.',
        },
        comment: { type: 'string', description: 'Optional note to the organiser.' },
      },
      required: ['eventId', 'response'],
    },
  },
]
