import { useMemo } from 'react'

import { useTaskAssignees } from '../../facades/tasks/hooks'
import { userDisplayLabel } from '../../lib/user-display-label'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import type { PersonColour } from '../../components/features/team-calendar/days'
import { useFamilyColours } from '../shell/useFamilyColours'

export type FamilyPerson = { userId: string; name: string; colour: PersonColour; self: boolean }

/**
 * Whom an item can be for: everyone in the family (`GET /api/v1/tasks/assignees`,
 * the selected team's people, as the ticket dialog reads them), the reader
 * first, each in the colour every family screen draws them in.
 */
export const useFamilyPeople = () => {
  const { me } = useAuthSession()
  const assignees = useTaskAssignees()
  const colours = useFamilyColours()
  const selfId = me?.user.id
  return useMemo(() => {
    const users = assignees.data ?? []
    const ordered = [...users].sort((left, right) => Number(right.id === selfId) - Number(left.id === selfId))
    const people: FamilyPerson[] = ordered.map((user) => ({
      colour: colours.get(user.id)!,
      name: userDisplayLabel(user.displayName),
      self: user.id === selfId,
      userId: user.id,
    }))
    return { byId: new Map(people.map((person) => [person.userId, person])), people }
  }, [assignees.data, colours, selfId])
}

export type FamilyPeople = ReturnType<typeof useFamilyPeople>
