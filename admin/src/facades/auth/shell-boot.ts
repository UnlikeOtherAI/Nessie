import type { QueryClient } from '@tanstack/react-query'
import { ShellBootSchema, type MeResponse, type ShellBoot } from '@nessie/schemas'
import { AuthSessionApiError, isAdmissionRefusal,
  type AuthSessionApi, type SessionSnapshot } from '@nessie/client-core'
import { getBaseUrl } from '../../lib/api-client'
import { teamPathSegment } from '../../lib/team-path'
import { authKeys } from './keys'
import { organizationKeys, themeSettingsKeys } from '../organization/keys'
import { tenantHostKeys } from '../team/keys'
import { billingKeys } from '../billing/keys'
import { siteAgentKeys } from '../site-agents/keys'

import { seedCompositeData as setShellBootData, seedCompositeMember } from '../composite-cache'
export { CompositeRefusalError as ShellBootRefusalError,
  useCompositeRefusalSubscription as useShellBootRefusalSubscription,
  seedCompositeRefusal as seedShellBootRefusal, copyCompositeQuery as copyShellBootQuery } from '../composite-cache'

/**
 * Boot could not answer: an API instance older than this bundle while a deploy
 * swaps (404), a gateway fault, or a body this bundle cannot read. Auth,
 * admission and rate-limit refusals are boot's own answers and never this.
 * The session read boot replaces still decides, and each projection loads
 * through its own endpoint.
 */
export class ShellBootUnavailableError extends Error {
  constructor(message: string, cause: unknown) { super(message, { cause }) }
}

const ownsRefusal = (error: AuthSessionApiError): boolean => error.status === 401 || error.status === 403
  || error.status === 429 || isAdmissionRefusal(error.status, error.code)

export const fetchShellBoot = async (token: string): Promise<ShellBoot> => {
  // Startup precedes configureTeamPath. The server interprets the optional
  // first path segment only on an organisation host, just as /hosts/team does.
  const query = new URLSearchParams({ host: window.location.hostname })
  const team = teamPathSegment(window.location.pathname)
  if (team) query.set('team', team)
  // Session restoration owns refusal recovery. Do not attach the team-content
  // client's renewal policy to a candidate that has not been applied yet.
  let response: Response
  try {
    response = await fetch(`${getBaseUrl()}/api/shell/boot?${query}`, {
      headers: { authorization: `Bearer ${token}` }, credentials: 'include',
    })
  } catch (cause) { throw new ShellBootUnavailableError('Shell boot could not be reached', cause) }
  if (!response.ok) {
    const text = await response.text()
    let code: string | undefined
    let message = text || `${response.status} ${response.statusText}`
    try {
      const payload = JSON.parse(text) as { error?: { code?: string; message?: string } }
      code = payload.error?.code
      message = payload.error?.message ?? message
    } catch { /* An HTML gateway failure carries no code. */ }
    const retryAfter = Number(response.headers.get('retry-after'))
    const refusal = new AuthSessionApiError(message, code, response.status,
      response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined)
    if (ownsRefusal(refusal)) throw refusal
    throw new ShellBootUnavailableError(`Shell boot answered ${response.status}`, refusal)
  }
  const payload = await response.json().catch(() => null) as { data?: unknown } | null
  const boot = ShellBootSchema.safeParse(payload?.data)
  if (!boot.success) {
    throw new ShellBootUnavailableError('Shell boot answered in a shape this bundle cannot read', boot.error)
  }
  return boot.data
}

/** Staging is per provider; an old credential never publishes into a new cache. */
export const createShellBootStaging = () => {
  const answers = new WeakMap<MeResponse, ShellBoot>()
  return {
    read: (me: MeResponse): ShellBoot | undefined => answers.get(me),
    prepare: async (token: string, me?: MeResponse): Promise<ShellBoot> => {
      const boot = await fetchShellBoot(token)
      if (me && (me.user.id !== boot.me.user.id || me.context.organizationId !== boot.me.context.organizationId
        || me.context.teamId !== boot.me.context.teamId || me.context.projectId !== boot.me.context.projectId
        || me.session.sessionId !== boot.me.session.sessionId)) {
        throw new Error('Shell boot does not match the candidate session')
      }
      answers.set(boot.me, boot)
      if (me) answers.set(me, boot)
      return boot
    },
  }
}

export const fetchBootSession = async (
  api: AuthSessionApi, token: string | null, staging: ReturnType<typeof createShellBootStaging>,
): Promise<SessionSnapshot> => {
  if (!token) return api.fetchSession(token)
  try {
    const boot = await staging.prepare(token)
    return { kind: 'authenticated', me: boot.me }
  } catch (error) {
    if (error instanceof ShellBootUnavailableError) return api.fetchSession(token)
    if (!(error instanceof AuthSessionApiError)) throw error
    if (error.status === 401 || (error.status === 403
      && (error.code === 'UOA_SESSION_REQUIRED' || error.code === 'SSO_TEAM_REAUTH_REQUIRED'))) {
      return { kind: 'unauthenticated', code: error.code }
    }
    if (isAdmissionRefusal(error.status, error.code)) return { kind: 'refused', code: error.code }
    throw error
  }
}

export const seedShellBoot = (client: QueryClient, boot: ShellBoot): void => {
  const { me } = boot
  setShellBootData(client, authKeys.me, me)
  seedCompositeMember(client, organizationKeys.current, boot, 'organization')
  const themesKey = themeSettingsKeys.scope(me.user.id, me.context.organizationId, me.context.teamId)
  seedCompositeMember(client, themesKey, boot, 'themes')
  const billingKey = billingKeys.access(me.user.id, me.context.organizationId, me.context.teamId, me.session.sessionId)
  seedCompositeMember(client, billingKey, boot, 'billingAccess')
  seedCompositeMember(client, siteAgentKeys.pilot(), boot, 'siteAgentPilot')
  // Seed the exact route scope the tenant gate will observe after host resolve.
  const hostname = window.location.hostname
  const host = client.getQueryData<{ kind: string | null }>(tenantHostKeys.resolve(hostname))
  const slug = host && host.kind !== 'organisation' ? null : teamPathSegment(window.location.pathname)
  const tenantKey = tenantHostKeys.team(hostname, slug)
  seedCompositeMember(client, tenantKey, boot, 'tenantTeam')
}
