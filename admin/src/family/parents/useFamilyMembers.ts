import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import {
  isAdminRole,
  type MemberSupervision,
  type PeopleRosterPage,
  type SupervisionAgeBand,
  type TeamInvitationRecord,
} from '@nessie/schemas'

import { supervisionKeys } from '../../facades/supervision/keys'
import { useTaskAssignees } from '../../facades/tasks/hooks'
import { peopleKeys } from '../../facades/users/keys'
import { useMemberInvitations } from '../../facades/users/member-roster'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { personColours, type PersonColour } from '../../components/features/team-calendar/days'

/** How a family names a member: a team admin is a parent, a supervised member a child, anyone else a grown-up. */
export type FamilyRole = 'parent' | 'grown-up' | 'child'

export type FamilyMember = {
  /** Stable per row: the UOA subject on a bound family, the local id otherwise. */
  key: string
  userId: string | null
  uoaSub: string | null
  name: string
  email: string | null
  avatarUrl: string | null
  role: FamilyRole
  ageBand: SupervisionAgeBand | null
  colour: PersonColour
  self: boolean
}

/** The family's people from one read of the team's roster; a family is small, so one page holds it. */
export const FAMILY_ROSTER_LIMIT = 100

const rosterKey = (teamId: string) => [...peopleKeys.all, 'family-parents', teamId] as const

/**
 * Everyone in the family, with what makes each a parent, another grown-up or a
 * child (docs/plans/2026-11-17-family-teams/parents-and-children.md#roles):
 * the team's roster as UOA (or, unbound, the install) answers it through
 * `GET /api/v1/identity/people`, the role from the roster, and supervision from
 * `GET /api/v1/identity/people/:userId/supervision`, and each person's chosen colour from
 * `GET /api/v1/tasks/assignees` (as Lists reads it). Nothing of it is stored:
 * every read is one the work interface already makes.
 */
export const useFamilyMembers = (options: { invitations?: boolean } = {}) => {
  const api = useApiClient()
  const { me } = useAuthSession()
  const teamId = me?.context.teamId ?? ''
  const roster = useQuery<PeopleRosterPage>({
    enabled: Boolean(teamId),
    queryKey: rosterKey(teamId),
    queryFn: () => api.get(`/api/v1/identity/people?team=${encodeURIComponent(teamId)}&status=ACTIVE&limit=${FAMILY_ROSTER_LIMIT}`),
  })
  const rows = useMemo(() => roster.data?.items ?? [], [roster.data])
  const userIds = useMemo(() => [...new Set(rows.flatMap((row) => (row.userId ? [row.userId] : [])))], [rows])
  const supervision = useQueries({
    queries: userIds.map((userId) => ({
      queryKey: supervisionKeys.member(teamId, userId),
      queryFn: () => api.get<MemberSupervision>(`/api/v1/identity/people/${encodeURIComponent(userId)}/supervision`),
      staleTime: 30_000,
    })),
  })
  const supervisionById = new Map(supervision.flatMap((query) => (query.data ? [[query.data.userId, query.data]] : [])))
  const assignees = useTaskAssignees()
  const chosenColours = new Map((assignees.data ?? []).map((user) => [user.id, user.colour ?? null]))
  const invitations = useMemberInvitations('team', options.invitations === true && roster.data?.source === 'provider',
    teamId || undefined)

  // Rebuilt each render: a family is a handful of rows, and the supervision
  // answers arrive one query at a time.
  const people = rows.map((row) => {
      const role = row.teamRole ?? ('orgRole' in row ? row.orgRole : undefined)
      const mark = row.userId ? supervisionById.get(row.userId) : undefined
      return {
        key: 'uoaSub' in row && row.uoaSub ? row.uoaSub : row.userId ?? row.email ?? '',
        userId: row.userId ?? null,
        uoaSub: 'uoaSub' in row && row.uoaSub ? row.uoaSub : null,
        name: userDisplayLabel(row.displayName ?? null),
        email: row.email ?? null,
        avatarUrl: ('uoaSub' in row ? row.avatarImageUrl : row.avatarUrl) ?? null,
        role: (isAdminRole(role) ? 'parent' : mark?.supervised ? 'child' : 'grown-up') as FamilyRole,
        ageBand: mark?.ageBand ?? null,
        self: row.userId === me?.user.id,
      }
  })
  // Each person in the colour they chose, as Calendar and Lists draw them, else the family's turn.
  const colours = personColours(people.map((person) => ({
    userId: person.key, colour: person.userId ? chosenColours.get(person.userId) ?? null : null,
  })))
  const members: FamilyMember[] = people.map((person) => ({ ...person, colour: colours.get(person.key)! }))

  return {
    members,
    children: members.filter((member) => member.role === 'child'),
    source: roster.data?.source ?? null,
    invitations: (invitations.items ?? []) as TeamInvitationRecord[],
    invitationsQuery: invitations,
    query: roster,
    supervisionPending: supervision.some((query) => query.isPending),
  }
}

export type FamilyMembers = ReturnType<typeof useFamilyMembers>
