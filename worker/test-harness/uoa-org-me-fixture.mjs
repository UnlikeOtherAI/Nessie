import { createHash, createPublicKey, verify } from 'node:crypto'
import { createRequire } from 'node:module'

const requireRuntime = createRequire(new URL('../../packages/runtime/package.json', import.meta.url))
const undici = requireRuntime('undici')

const fixtureOrigin = process.env.SMOKE_UOA_BASE_URL
const expectedDomain = process.env.SMOKE_UOA_DOMAIN
const expectedOrganizationId = process.env.SMOKE_UOA_ORGANIZATION_ID
const expectedSubject = process.env.SMOKE_UOA_SUBJECT
const expectedTeamId = process.env.SMOKE_UOA_TEAM_ID
const expectedTokenVersion = Number(process.env.SMOKE_UOA_TOKEN_VERSION)
const publicKey = createPublicKey(Buffer.from(
  process.env.SMOKE_UOA_PUBLIC_KEY_B64 ?? '',
  'base64',
).toString('utf8'))
const originalFetch = undici.fetch

const assertion = (value) => {
  const [header, payload, signature] = value?.split('.') ?? []
  if (!header || !payload || !signature) return null
  try {
    return {
      header: JSON.parse(Buffer.from(header, 'base64url').toString('utf8')),
      payload: JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')),
      signature: Buffer.from(signature, 'base64url'),
      signingInput: `${header}.${payload}`,
    }
  } catch {
    return null
  }
}

const requestUrl = (input) =>
  input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)

const orgMeResponse = (status, body) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json' },
  status,
})

const validAssertion = (value) => {
  const now = Math.floor(Date.now() / 1000)
  const active = value && typeof value.payload.active === 'object' && value.payload.active
  return Boolean(
    value
    && value.header.alg === 'RS256'
    && value.payload.aud === `${fixtureOrigin}/org`
    && value.payload.exp > now
    && value.payload.iat <= now
    && value.payload.iss === expectedDomain
    && value.payload.sub === expectedSubject
    && value.payload.tv === expectedTokenVersion
    && value.payload.assurance_ref === process.env.SMOKE_UOA_ASSURANCE_REF
    && active.orgId === expectedOrganizationId
    && active.teamId === expectedTeamId
    && verify('RSA-SHA256', Buffer.from(value.signingInput), publicKey, value.signature),
  )
}

undici.fetch = async (input, init) => {
  const url = requestUrl(input)
  if (url.origin !== fixtureOrigin) return originalFetch(input, init)
  const rosterPath = `/org/organisations/${expectedOrganizationId}/teams/${expectedTeamId}/members`
  if (!['/org/me', '/org/assurance/validate', rosterPath].includes(url.pathname)) {
    return orgMeResponse(404, { code: 'NOT_FOUND' })
  }
  const headers = new Headers(init?.headers)
  const clientHash = createHash('sha256').update(expectedDomain + process.env.UOA_CLIENT_SECRET).digest('hex')
  if (url.searchParams.get('domain') !== expectedDomain
    || url.searchParams.get('config_url') !== process.env.UOA_CONFIG_URL
    || headers.get('authorization') !== `Bearer ${clientHash}`
    || !validAssertion(assertion(headers.get('x-uoa-subject-assertion')))) {
    return orgMeResponse(403, { code: 'INVALID_SUBJECT_TOKEN' })
  }
  if (url.pathname === rosterPath) {
    if (init?.method !== 'GET') return orgMeResponse(405, { code: 'METHOD_NOT_ALLOWED' })
    const subjects = url.searchParams.get('subject_ids')?.split(',')
    const visible = !subjects || subjects.includes(expectedSubject)
    return orgMeResponse(200, { ok: true, data: visible ? [{ subject: expectedSubject,
      orgRole: 'owner', teamRole: 'admin', status: 'ACTIVE', displayName: 'Smoke owner', email: null }] : [],
      total: visible ? 1 : 0, meta: { hasMore: false, nextCursor: null, prevCursor: null } })
  }
  if (url.pathname === '/org/assurance/validate') {
    let body
    try { body = JSON.parse(String(init?.body)) } catch { return orgMeResponse(400, { code: 'INVALID_BODY' }) }
    if (init?.method !== 'POST' || body.assurance_ref !== process.env.SMOKE_UOA_ASSURANCE_REF
      || body.org_id !== expectedOrganizationId || body.team_id !== expectedTeamId) {
      return orgMeResponse(403, { code: 'ASSURANCE_SCOPE_MISMATCH' })
    }
    const expiresAt = new Date(process.env.SMOKE_UOA_ASSURANCE_EXPIRES_AT)
    if (expiresAt.getTime() <= Date.now()) return orgMeResponse(403, { code: 'ASSURANCE_EXPIRED' })
    return orgMeResponse(200, { ok: true, active: true, assurance_id: process.env.SMOKE_UOA_ASSURANCE_ID,
      client_domain: expectedDomain, connection_id: process.env.SMOKE_UOA_CONNECTION_ID,
      policy_generation: 1, method: 'sso', expires_at: expiresAt.toISOString(),
      recheck_by: new Date(Math.min(expiresAt.getTime(), Date.now() + 60_000)).toISOString() })
  }
  return orgMeResponse(200, {
    self_identity: { subject: expectedSubject, display_name: 'Smoke owner', email: null, avatar_image_url: null },
    org: {
      org_id: expectedOrganizationId,
      org_role: 'owner',
      team_roles: { [expectedTeamId]: 'admin' },
      team_directory: [{ orgId: expectedOrganizationId, teamId: expectedTeamId,
        name: 'Smoke team', orgName: 'Smoke organization' }],
      teams: [expectedTeamId],
    },
  })
}
