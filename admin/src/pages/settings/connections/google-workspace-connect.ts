import type { GoogleCapabilityId } from '../../../lib/api-client'

export const GOOGLE_WORKSPACE_CAPABILITIES: ReadonlyArray<{
  descriptionKey: string
  id: GoogleCapabilityId
  labelKey: string
}> = [
  { descriptionKey: 'readCalendarDescription', id: 'calendar.read', labelKey: 'readCalendarLabel' },
  { descriptionKey: 'availabilityDescription', id: 'calendar.freebusy', labelKey: 'availabilityLabel' },
  { descriptionKey: 'manageEventsDescription', id: 'calendar.write', labelKey: 'manageEventsLabel' },
  { descriptionKey: 'meetDescription', id: 'meet.create', labelKey: 'meetLabel' },
]

export const googleWorkspaceStartInput = (capabilities: readonly GoogleCapabilityId[]) => ({
  capabilities: [...capabilities],
  provider: 'google' as const,
})
