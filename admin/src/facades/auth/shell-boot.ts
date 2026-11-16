import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ShellBootSchema, type MeResponse, type ShellBoot } from '@nessie/schemas'
import { ApiClientError, AuthSessionApiError, isAdmissionRefusal,
  type AuthSessionApi, type SessionSnapshot } from '@nessie/client-core'
import { getBaseUrl } from '../../lib/api-client'
import { teamPathSegment } from '../../lib/team-path'
import { authKeys } from './keys'
import { organizationKeys, themeSettingsKeys } from '../organization/keys'
import { tenantHostKeys } from '../team/keys'
import { billingKeys } from '../billing/keys'
import { siteAgentKeys } from '../site-agents/keys'

export class ShellBootRefusalError extends ApiClientError {}

/** Attach to a cached refusal without React Query re-fetching on an enable/key change. */
export const useShellBootRefusalSubscription = (client: QueryClient, queryKey: QueryKey, enabled: boolean): boolean => {
  const error = client.getQueryState(queryKey)?.error
  const [observed, setObserved] = useState<ShellBootRefusalError>()
  useEffect(() => {
    if (!(error instanceof ShellBootRefusalError)) {
      if (observed) setObserved(undefined)
    } else if (enabled && observed !== error) setObserved(error)
  }, [enabled, error, observed])
  // A first inactive subscription applies the new options without a fetch;
  // subscribing on the following commit honours retryOnMount:false. Later
  // invalidation and explicit retry retain their ordinary recovery behaviour.
  return !(error instanceof ShellBootRefusalError) || observed === error
}

export const fetchShellBoot = async (token: string): Promise<ShellBoot> => {
  // Startup precedes configureTeamPath. The server interprets the optional
  // first path segment only on an organisation host, just as /hosts/team does.
  const query = new URLSearchParams({ host: window.location.hostname })
  const team = teamPathSegment(window.location.pathname)
  if (team) query.set('team', team)
  // Session restoration owns refusal recovery. Do not attach the team-content
  // client's renewal policy to a candidate that has not been applied yet.
  const response = await fetch(`${getBaseUrl()}/api/shell/boot?${query}`, {
    headers: { authorization: `Bearer ${token}` }, credentials: 'include',
  })
  if (!response.ok) {
    const text = await response.text()
    let code: string | undefined
    let message = text || `${response.status} ${response.statusText}`
    try {
      const payload = JSON.parse(text) as { error?: { code?: string; message?: string } }
      code = payload.error?.code
      message = payload.error?.message ?? message
    } catch { /* An HTML gateway failure is still a retryable transport refusal. */ }
    const retryAfter = Number(response.headers.get('retry-after'))
    throw new AuthSessionApiError(message, code, response.status,
      response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined)
  }
  const payload = await response.json() as { data: unknown }
  return ShellBootSchema.parse(payload.data)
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
    if (!(error instanceof AuthSessionApiError)) throw error
    if (error.status === 401 || (error.status === 403
      && (error.code === 'UOA_SESSION_REQUIRED' || error.code === 'SSO_TEAM_REAUTH_REQUIRED'))) {
      return { kind: 'unauthenticated', code: error.code }
    }
    if (isAdmissionRefusal(error.status, error.code)) return { kind: 'refused', code: error.code }
    throw error
  }
}

export const seedShellBootRefusal = (client: QueryClient, queryKey: QueryKey,
  refusal: { status: number; code: string; message: string; details?: unknown },
): void => {
  void client.cancelQueries({ queryKey, exact: true }, { revert: false })
  const query = client.getQueryCache().build(client, { queryKey })
  const error = new ShellBootRefusalError(refusal.message, refusal.code, refusal.status, refusal.details)
  query.setState({
    error, errorUpdateCount: query.state.errorUpdateCount + 1, fetchFailureCount: 1, fetchFailureReason: error,
    status: 'error', fetchStatus: 'idle', errorUpdatedAt: Date.now(),
  })
}

/** Re-seed a mounted team client after renewal as well as on its first mount. */
export const copyShellBootQuery = (source: QueryClient, target: QueryClient, queryKey: QueryKey): void => {
  if (source === target) return
  const answer = source.getQueryState(queryKey)
  const current = target.getQueryState(queryKey)
  if (!answer || Math.max(answer.dataUpdatedAt, answer.errorUpdatedAt)
    <= Math.max(current?.dataUpdatedAt ?? 0, current?.errorUpdatedAt ?? 0)) return
  const newerData = current && current.dataUpdatedAt > answer.dataUpdatedAt
    ? { data: current.data, dataUpdatedAt: current.dataUpdatedAt } : {}
  void target.cancelQueries({ queryKey, exact: true }, { revert: false })
  target.getQueryCache().build(target, { queryKey }).setState({ ...answer, ...newerData, fetchStatus: 'idle' })
}

const setShellBootData = (client: QueryClient, queryKey: QueryKey, data: unknown): void => {
  void client.cancelQueries({ queryKey, exact: true }, { revert: false })
  client.setQueryData(queryKey, data)
}

export const seedShellBoot = (client: QueryClient, boot: ShellBoot): void => {
  const { me } = boot
  setShellBootData(client, authKeys.me, me)
  if (boot.refusals?.organization) seedShellBootRefusal(client, organizationKeys.current, boot.refusals.organization)
  else setShellBootData(client, organizationKeys.current, boot.organization)
  const themesKey = themeSettingsKeys.scope(me.user.id, me.context.organizationId, me.context.teamId)
  if (boot.refusals?.themes) seedShellBootRefusal(client, themesKey, boot.refusals.themes)
  else setShellBootData(client, themesKey, boot.themes)
  const billingKey = billingKeys.access(me.user.id, me.context.organizationId, me.context.teamId, me.session.sessionId)
  if (boot.refusals?.billingAccess) seedShellBootRefusal(client, billingKey, boot.refusals.billingAccess)
  else setShellBootData(client, billingKey, boot.billingAccess)
  if (boot.refusals?.siteAgentPilot) seedShellBootRefusal(client, siteAgentKeys.pilot(), boot.refusals.siteAgentPilot)
  else setShellBootData(client, siteAgentKeys.pilot(), boot.siteAgentPilot)
  // Seed the exact route scope the tenant gate will observe after host resolve.
  const hostname = window.location.hostname
  const host = client.getQueryData<{ kind: string | null }>(tenantHostKeys.resolve(hostname))
  const slug = host && host.kind !== 'organisation' ? null : teamPathSegment(window.location.pathname)
  const tenantKey = tenantHostKeys.team(hostname, slug)
  if (boot.refusals?.tenantTeam) seedShellBootRefusal(client, tenantKey, boot.refusals.tenantTeam)
  else setShellBootData(client, tenantKey, boot.tenantTeam)
}
