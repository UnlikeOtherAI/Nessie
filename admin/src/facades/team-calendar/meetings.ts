import { ApiClientError } from '@nessie/client-core'
import { useQueryClient } from '@tanstack/react-query'
import {
  MeetingAccessSchema, MeetingRefusalSchema,
  type MeetingAccess, type MeetingCreate, type MeetingCreated, type MeetingRefusal,
} from '@nessie/schemas'
import { useMemo } from 'react'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiQuery } from '../shared/api-hooks'
import { useUsers } from '../users/hooks'
import { useFullTeamRoster } from '../users/team-members'
import { teamCalendarKeys } from './keys'

/** Ask on each opening. The visible week describes availability, not permission to create a meeting. */
export const useMeetingAccess = (teamId: string | null) => useApiQuery<MeetingAccess>({
  queryKey: teamCalendarKeys.meetingAccess(teamId),
  path: '/api/v1/comms/calendar/meetings/access',
  schema: MeetingAccessSchema,
  gcTime: 0,
  retry: false,
  refetchOnMount: 'always',
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
})

/**
 * Schedule a meeting (`POST /api/v1/comms/calendar/meetings`): one event on the
 * organiser's own calendar, the guests invited by the provider. It is the
 * function agents' `calendar_event_create` calls
 * (docs/standards/team-calendar.md → "A meeting for a group"). Never retried:
 * an unclear answer may mean the meeting exists.
 */
export const useScheduleMeeting = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (meeting: MeetingCreate) => apiClient.post<MeetingCreated>('/api/v1/comms/calendar/meetings', meeting),
    // The new event is on the organiser's row at the next read.
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: teamCalendarKeys.all }) },
    retry: false,
  })
}

/** Why the organiser's calendar would not take the meeting, when the server named a remedy. */
export const meetingRefusalOf = (error: unknown): MeetingRefusal | null => {
  if (!(error instanceof ApiClientError) || error.code !== 'CALENDAR_NOT_WRITABLE') return null
  const parsed = MeetingRefusalSchema.safeParse((error.details as { reason?: unknown } | undefined)?.reason)
  return parsed.success ? parsed.data : null
}

/**
 * The addresses the team's people are invited at, by user id, read from the
 * directory the reader already sees: the sign-in provider's roster, or the
 * local people of an install without one. Used only to fill the guests field,
 * which the organiser reads before anything is sent; a person with no address
 * here is simply not filled in.
 */
export const useTeamGuestAddresses = (teamId: string | null, enabled: boolean) => {
  const roster = useFullTeamRoster(teamId, 'ACTIVE', enabled)
  // An install with no sign-in provider has no roster to ask; its people are the local ones.
  const local = enabled && roster.isError
  const users = useUsers(local)
  // A disabled query can still hold cached rows. Only use the directory that
  // answered this lookup, never a cached local address beside a live roster.
  const members = enabled && roster.isSuccess ? roster.data : undefined
  const fallback = local && users.isSuccess ? users.data : undefined
  const addresses = useMemo(() => {
    const result = new Map<string, string>()
    for (const member of members ?? []) {
      if (member.userId && member.email) result.set(member.userId, member.email)
    }
    for (const user of fallback ?? []) {
      const email = (user as { email?: string | null }).email
      if (email) result.set(user.id, email)
    }
    return result
  }, [fallback, members])
  const loading = enabled && Boolean(teamId) && (roster.isPending || roster.isFetching
    || (local && (users.isPending || users.isFetching)))
  return { addresses, loading }
}
