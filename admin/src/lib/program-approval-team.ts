import { signInContinuationOf } from '../navigation/sign-in-continuation'
import { readPendingExternalAuth } from './pkce'
import { hasWebExternalAuthCallback } from './external-auth-callback'
import { isNativeShell } from './tenant-navigation'
import { parseTenantReturn, readTenantReturn } from './tenant-return'

export const hasProgramTeamBinding = (params: URLSearchParams) =>
  params.has('approvalOrg') || params.has('approvalTeam')

/** A program return binds a request to the exact directory row picked on the shared entry. */
export const programApprovalTeam = (url: Pick<URL, 'pathname' | 'searchParams'>) => {
  if (!url.pathname.endsWith('/settings/security')) return null
  const requestId = url.searchParams.get('authorize')
  const organizationId = url.searchParams.get('approvalOrg')
  const teamId = url.searchParams.get('approvalTeam')
  return requestId && organizationId && teamId ? { requestId, organizationId, teamId } : null
}

/** Both the top-level appearance providers and the router observe this connection. */
export const browserProgramEntry = (location: { pathname: string; search: string; state?: unknown }) => {
  if (typeof window === 'undefined' || isNativeShell()) return null
  const params = new URLSearchParams(location.search)
  if (location.pathname === '/settings/security' && (hasProgramTeamBinding(params) || params.get('browser') === '1')) {
    const requestId = params.get('authorize')
    if (!requestId) return null
    return { requestId, team: programApprovalTeam({ pathname: location.pathname, searchParams: params }) }
  }
  if (location.pathname !== '/login') return null
  if (hasWebExternalAuthCallback(location.search)) {
    const pending = readPendingExternalAuth()
    if (pending?.targetTeam && pending.state === params.get('state') && pending.successPath) {
      const resume = new URL(pending.successPath, window.location.origin)
      const selected = parseTenantReturn(resume.searchParams.get('return'), window.location.origin)
      if (selected && programApprovalTeam(selected)) return { requestId: null, team: null }
    }
  }
  const target = parseTenantReturn(params.get('return') ?? readTenantReturn(), window.location.origin)
  const continuation = signInContinuationOf(location.state)
  return (target && programApprovalTeam(target))
    || (continuation && new URL(continuation, window.location.origin).searchParams.has('authorize'))
    ? { requestId: null, team: null } : null
}
