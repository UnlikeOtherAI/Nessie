export const weeklyMatrixCase = { variant: 'same-key weekly recipient matrix', database: 'weekly_projection_test_matrix' }
export const weeklySignOutCase = { variant: 'standing grant survives sign-out', database: 'weekly_projection_test_signout' }
export const weeklyCadenceCase = { variant: 'owner edits weekly cadence', database: 'weekly_projection_test_cadence' }
export const weeklyManagerCase = { variant: 'organisation owner saves weekly cadence', database: 'weekly_projection_test_manager' }
export const weeklyDestinationCase = { variant: 'organisation owner changes weekly destination', database: 'weekly_projection_test_destination' }
export const weeklyCadenceCases = [weeklyCadenceCase, weeklyManagerCase]
export const weeklyRetirementCase = { variant: 'retired publication room retains its post', database: 'weekly_projection_test_retired' }

export const weeklyRecipientCases = [
  { variant: 'same recipient over signed HTTP and paired MCP', database: 'weekly_projection_test_recipient' },
  { variant: 'wholly missed occurrence', database: 'weekly_projection_test_missed' },
]

export const weeklyPublicationCases = [
  ...weeklyRecipientCases,
  weeklySignOutCase,
  ...weeklyCadenceCases,
  weeklyRetirementCase,
  { variant: 'original', database: 'weekly_projection_test_original' },
  { variant: 'changed metadata', database: 'weekly_projection_test_metadata' },
  { variant: 'one more event', database: 'weekly_projection_test_extra' },
]

export const weeklyOrderCases = [
  { variant: 'withdrawal before first read', database: 'weekly_projection_test_withdrawn', expected: { reads: 0, writes: 0 } },
  { variant: 'withdrawal after aggregate read', database: 'weekly_projection_test_afterread', expected: { reads: 1, writes: 0 } },
  { variant: 'withdrawal after aggregate read with regrant', database: 'weekly_projection_test_regrant',
    expected: { reads: 1, writes: 0 } },
  { variant: 'withdrawal waiting on publication', database: 'weekly_projection_test_waiting', expected: { reads: 1, writes: 1 } },
  { variant: 'publication without contention', database: 'weekly_projection_test_control', expected: { reads: 1, writes: 1 } },
]
