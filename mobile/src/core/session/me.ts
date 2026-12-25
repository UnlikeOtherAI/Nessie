import type { MeResponse } from '../contract'
import { fieldsOf, readData, textOf } from '../navigation/read'
import type { SessionRequest } from './request'
import type { SessionStore } from './store'

/** What tells one account of this device from another. An account without an address has only its name. */
export const accountLabel = ({ displayName, email }: Pick<MeResponse['user'], 'displayName' | 'email'>): string =>
  email ?? displayName ?? ''

/**
 * Reads the person's record again: their teams and invitations come with it,
 * from the service that owns them. An answer for a session that has ended
 * meanwhile is dropped by the store.
 */
export const readMeAgain = async (
  store: Pick<SessionStore, 'session' | 'learnMe'>, request: SessionRequest,
): Promise<void> => {
  const generation = store.session()?.generation
  if (generation === undefined) return
  const me = fieldsOf(await readData(request, '/api/auth/me'))
  if (!textOf(fieldsOf(me.user).id) || !textOf(fieldsOf(me.context).teamId)) {
    throw new Error('The server answered with a record of nobody.')
  }
  // Checked as far as the core relies on it, like the copy native parses (`outcome.ts`).
  store.learnMe(generation, me as unknown as MeResponse)
}
