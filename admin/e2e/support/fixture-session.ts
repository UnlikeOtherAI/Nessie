import type { MeResponse } from '@nessie/schemas'
import { activateTeamContent } from '../../src/lib/team-content-context'
import type { AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { installAgentFixtureFetch } from './agent-fixture-fetch'

/** For isolated UI fixtures with a stubbed API. Admit their team before
 * mounting content, without running the browser's sign-in or persistence. */
export function installFixtureSession(me: MeResponse | null): AuthSessionContextValue {
  installAgentFixtureFetch(async url => {
    if (url.origin === location.origin && url.pathname === '/api/auth/me' && me) {
      return Response.json({ data: me })
    }
    return Response.json({ error: { message: 'Not in fixture' } }, { status: me ? 404 : 401 })
  })
  if (me) activateTeamContent({ apiOrigin: location.origin, userId: me.user.id,
    organizationId: me.context.organizationId, teamId: me.context.teamId })
  const session: Partial<AuthSessionContextValue> = {
    me, token: null, sessionState: me ? 'authenticated' : 'unauthenticated', startupSettled: true,
    applyMeResponse: async () => undefined,
    readCurrentUserId: () => me?.user.id ?? null,
    readCurrentToken: () => null,
    readCurrentAccountSlot: () => null,
    readCurrentSessionScope: () => null,
  }
  return session as AuthSessionContextValue
}
