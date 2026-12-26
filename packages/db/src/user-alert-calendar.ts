import type { Prisma } from '@prisma/client'

import type { UserAlertVisibilityInput } from './user-alert-authority.js'

/**
 * Planned work that changed for somebody (docs/standards/nessie-calendars.md →
 * "The bell"). News of a shift lasts while the shift does and still names the
 * reader; what somebody said about a shift the reader planned lasts while they
 * are its planner. A removed shift has nothing left to ask: its row carries
 * what it was, and stays.
 */
export const calendarShiftAlertVisibility = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput[] => [
  {
    kind: 'calendar_shift',
    ...(input.teamId ? { AND: [{ metadata: { path: ['teamId'], equals: input.teamId } }] } : {}),
    OR: [
      { nessieCalendarEventId: null, metadata: { path: ['reason'], equals: 'removed' } },
      { nessieCalendarEvent: { is: {
        organizationId: input.organizationId, draft: false,
        ...(input.teamId ? { teamId: input.teamId } : {}),
        OR: [{ everyone: true }, { attendeeUserIds: { has: input.userId } }, { createdByUserId: input.userId }],
      } } },
    ],
  },
]
