import { administrationFixture, ids } from '../organization-admin/fixtures.mjs'

export const ssoFixture = ({ role = 'owner', mode = 'uoa', state = 'active', fail = false,
  failManagement = false, empty = false, delay = 0 } = {}) => {
  const base = administrationFixture(role, { source: 'provider' })
  const calls = []
  const respond = async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/v1/identity/organizations/current/sso') {
      calls.push(path)
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
      if (fail) return route.fulfill({ status: 503, json: { error: { code: 'UOA_UNAVAILABLE', message: 'Unavailable' } } })
      return route.fulfill({ json: { data: { version: 1, mode, canManage: role === 'owner' && mode === 'uoa',
        connections: mode === 'local' || empty ? [] : [{ id: 'connection-one', displayName: 'Acme Microsoft', protocol: 'oidc', status: state }],
        enforcement: state === 'active' && !empty && mode === 'uoa' ? 'required_for_all_members' : 'off' } } })
    }
    if (path === '/api/v1/identity/organizations/current/sso/management-continuation') {
      calls.push(path)
      if (failManagement === 'reauth') return route.fulfill({ status: 403, json: { error: {
        code: 'SSO_MANAGEMENT_REAUTH_REQUIRED', message: 'Independent sign-in required',
      } } })
      if (failManagement) return route.fulfill({ status: 503, json: { error: { code: 'UOA_UNAVAILABLE', message: 'Unavailable' } } })
      const destination = new URL('https://authentication.example/auth')
      destination.search = new URLSearchParams({ config_url: 'https://app.example/uoa.json',
        flow: 'organisation_management', management_org_id: ids.org,
        code_challenge: 'C'.repeat(43), code_challenge_method: 'S256', state: 'S'.repeat(43) }).toString()
      return route.fulfill({ json: { data: { managementUrl: destination.toString(), expiresAt: null } } })
    }
    return base.respond(route)
  }
  return { calls, respond }
}

export const loginFixture = ({ failBrowser = false } = {}) => {
  const launches = []
  const browserEntries = []
  return { launches, browserEntries, respond: async (route) => {
    const url = new URL(route.request().url())
    const json = (data) => route.fulfill({ json: { data } })
    if (['/api/auth/me', '/api/auth/refresh'].includes(url.pathname)) return route.fulfill({ status: 401 })
    if (url.pathname === '/api/auth/providers') return json([{ providerId: 'corporate-uoa', type: 'uoa',
      label: 'Continue with UnlikeOtherAI', enabled: true, autoRedirect: false }])
    if (url.pathname === '/api/auth/providers/corporate-uoa/authorize') {
      launches.push(url)
      return json({ authorizeUrl: 'https://authentication.example/auth?fixture=enterprise' })
    }
    if (url.pathname === '/api/auth/enterprise-sso/browser-entry') {
      const { ssoIntent } = route.request().postDataJSON()
      browserEntries.push(ssoIntent)
      if (failBrowser) return route.fulfill({ status: 503, json: { error: {
        code: 'BROWSER_SIGN_IN_UNAVAILABLE', message: 'Unavailable',
      } } })
      return json({ browserSignInUrl: `https://app.example/login?sso_intent=${ssoIntent}` })
    }
    if (url.pathname === '/api/v1/identity/brand') return json({ name: 'Nessie' })
    return json(null)
  } }
}
