import { useMemo } from 'react'

import { useTaskAssignees } from '../../facades/tasks/hooks'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { personColours, type PersonColour } from '../../components/features/team-calendar/days'

export type FamilyPerson = { userId: string; name: string; colour: PersonColour; self: boolean }

/**
 * Whom an item can be for: everyone in the family (`GET /api/v1/tasks/assignees`,
 * the selected team's people, as the ticket dialog reads them), the reader
 * first, each in the colour they chose or else the family's turn, through the
 * Calendar's one `personColours`.
 */
export const useFamilyPeople = () => {
  const { me } = useAuthSession()
  const assignees = useTaskAssignees()
  const selfId = me?.user.id
  return useMemo(() => {
    const users = assignees.data ?? []
    const ordered = [...users].sort((left, right) => Number(right.id === selfId) - Number(left.id === selfId))
    const colours = personColours(ordered.map((user) => ({ colour: user.colour ?? null, userId: user.id })))
    const people: FamilyPerson[] = ordered.map((user) => ({
      colour: colours.get(user.id)!,
      name: userDisplayLabel(user.displayName),
      self: user.id === selfId,
      userId: user.id,
    }))
    return { byId: new Map(people.map((person) => [person.userId, person])), people }
  }, [assignees.data, selfId])
}

export type FamilyPeople = ReturnType<typeof useFamilyPeople>
