import { isAdminRole } from '@nessie/schemas'

import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useDisplayUsers } from './display'

/** Enough names to act on; a longer list is a roster, not an answer. */
const MAX_CONTACTS = 3

type DirectoryPerson = {
  deactivatedAt?: string | null
  displayName: string | null
  email: string | null
  id: string
  role: string
}

/**
 * Who to ask for something only the organisation's owners and admins can
 * change: the ones among the people the viewer already sees — the working
 * team's directory (`GET /api/users/display`), which carries each person's
 * organisation role. Nobody outside the team is named: the team is the data
 * boundary, and the roster of the whole organisation is its administrators'
 * to read. Empty when none is in the team, or while the directory loads, and
 * the sentence then names the role instead of a person.
 */
export const administratorContactNames = (
  people: readonly DirectoryPerson[],
  viewerUserId: string | null,
): string[] => people
  .filter((person) => person.id !== viewerUserId && !person.deactivatedAt && isAdminRole(person.role))
  .map((person) => person.displayName?.trim() || person.email?.trim() || '')
  .filter((name) => name.length > 0)
  .slice(0, MAX_CONTACTS)

/** `enabled` is false for somebody who can make the change themselves: they need no one to ask. */
export const useAdministratorContacts = (enabled = true): string[] => {
  const { me } = useAuthSession()
  const people = useDisplayUsers(enabled)
  return enabled && people.data ? administratorContactNames(people.data, me?.user.id ?? null) : []
}
