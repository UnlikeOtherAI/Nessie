import { useMemo } from 'react'

import { personColours, type PersonColour } from '../../components/features/team-calendar/days'
import { useTaskAssignees } from '../../facades/tasks/hooks'

/**
 * Every person of the family in their colour, by user id: the one they chose,
 * or their turn in the fixed order Calendar uses (`familyPeopleOf`), so nobody
 * changes colour between two screens.
 */
export const useFamilyColours = (): ReadonlyMap<string, PersonColour> => {
  const people = useTaskAssignees().data
  return useMemo(() => personColours([...people ?? []]
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .map((user) => ({ colour: user.colour ?? null, userId: user.id }))), [people])
}
