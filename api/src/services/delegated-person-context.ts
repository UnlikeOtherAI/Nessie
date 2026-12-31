import { randomUUID } from 'node:crypto'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'

import type { readDelegatedCredentialAuthority } from './uoa-delegated-credential-authority.js'

type AllowedAuthority = Extract<Awaited<ReturnType<typeof readDelegatedCredentialAuthority>>, { status: 'allowed' }>

/**
 * The person behind a credential their own phone holds while the app is closed.
 *
 * Parsed, never cast. This context reaches the same authorization and
 * attribution code an ordinary session's does, and a hand-built literal that
 * merely satisfies TypeScript is exactly how a required field goes missing
 * without anything failing.
 */
export const delegatedPersonContext = (
  credential: { userId: string; sessionId: string; organizationId: string; projectId: string; teamId: string },
  { role, teamRoles, identity }: AllowedAuthority,
): AuthorizedActionContext => AuthorizedActionContextSchema.parse({
  actionContext: {
    effectiveUserId: credential.userId,
    requestId: randomUUID(),
    sessionId: credential.sessionId,
    uoaTeamRoles: teamRoles,
    ...(identity ? { uoaIdentity: identity } : {}),
  },
  actor: {
    actorId: credential.userId,
    actorType: 'user',
    // Read from live authority (UOA for bound organisations), never from
    // the token, so a demotion takes effect on the next request.
    roles: [role],
  },
  tenant: {
    organizationId: credential.organizationId,
    projectId: credential.projectId,
    teamId: credential.teamId,
  },
})
