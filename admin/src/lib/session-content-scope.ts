import { decodeJwtPayload } from '@nessie/client-core'
import type { MeResponse } from '@nessie/schemas'
import { z } from 'zod'
import i18n from '../i18n/i18n'
import type { TeamContentIdentity } from './team-content-context'

export class SessionContentBoundaryError extends Error {
  constructor() {
    super(i18n.t('forms.signInAgain', { ns: 'common' }))
    this.name = 'SessionContentBoundaryError'
  }
}

// Read-only presentation metadata. The API verifies the bearer and owns admission.
const ContentScopeSchema = z.object({
  sub: z.string().min(1), org: z.string().min(1), proj: z.string().min(1), team: z.string().min(1),
  sid: z.string().uuid(),
  sg: z.string().regex(/^(0|[1-9][0-9]*)$/).refine((value) =>
    value.length < 19 || (value.length === 19 && value <= '9223372036854775807')),
})
export const readSessionContentScope = (token: string | null): Readonly<z.infer<typeof ContentScopeSchema>> | null => {
  if (!token) return null
  const parsed = ContentScopeSchema.safeParse(decodeJwtPayload(token))
  return parsed.success ? Object.freeze(parsed.data) : null
}
export const sessionContentScopeKey = (token: string | null): string | null => {
  const scope = readSessionContentScope(token)
  return scope ? JSON.stringify([scope.sub, scope.org, scope.proj, scope.team, scope.sid, scope.sg]) : null
}
export const requireSessionContentIdentity = (
  apiOrigin: string, token: string | null, me: MeResponse,
): TeamContentIdentity => {
  const scope = readSessionContentScope(token)
  if (!scope || scope.sub !== me.user.id || scope.org !== me.context.organizationId
    || scope.proj !== me.context.projectId || scope.team !== me.context.teamId
    || scope.sid !== me.session?.sessionId) throw new SessionContentBoundaryError()
  return { apiOrigin, userId: scope.sub, organizationId: scope.org, teamId: scope.team,
    sessionId: scope.sid, scopeGeneration: scope.sg }
}
