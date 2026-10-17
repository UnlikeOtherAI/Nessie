import { z } from 'zod'
import { OrganizationSsoStatusSchema, OrganizationSsoManagementContinuationSchema,
  type UoaSessionIdentity } from '@nessie/schemas'
import { createUoaSubjectAssertion, loadUoaDelegatedIdentitySettings, requestUoaOrganization,
  UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError,
  type UoaDelegatedIdentitySettings, type UoaOrgRequestDeps } from '@nessie/runtime'

const StatusWire = z.object({ ok: z.literal(true), version: z.literal(1), client_domain: z.string(),
  org_id: z.string(), connections: z.array(z.object({ id: z.string().min(1).max(256),
    display_name: z.string().min(1).max(256), protocol: z.enum(['oidc', 'saml']),
    status: z.enum(['draft', 'testing', 'active', 'disabled', 'suspended']), })).max(100),
  enforcement: OrganizationSsoStatusSchema.shape.enforcement,
  capabilities: z.object({ manage_sso: z.boolean() }),
})
const ManagementWire = z.object({ ok: z.literal(true), management_url: z.string().url(),
  expires_at: z.null() })

type SsoDeps = UoaOrgRequestDeps & { settings?: UoaDelegatedIdentitySettings | null }
const settingsFor = (deps: SsoDeps): UoaDelegatedIdentitySettings => {
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (!settings) throw new UoaOrgRequestUnavailableError('UOA_SSO_UNAVAILABLE')
  return { ...settings, assuranceResolver: deps.assuranceResolver ?? settings.assuranceResolver }
}
const scopeFor = (externalOrgId: string, identity: UoaSessionIdentity | undefined) => {
  if (!identity || identity.organizationId !== externalOrgId || identity.tokenVersion === null) {
    throw new UoaOrgRequestRejectedError('UOA_SSO_FORBIDDEN', 403)
  }
  return { ...identity, tokenVersion: identity.tokenVersion }
}

export const readOrganizationSsoStatus = async (
  externalOrgId: string, identity: UoaSessionIdentity | undefined, deps: SsoDeps = {},
) => {
  const settings = settingsFor(deps)
  const scope = scopeFor(externalOrgId, identity)
  const payload = await requestUoaOrganization(settings,
    `/org/organisations/${encodeURIComponent(externalOrgId)}/sso/status`, { method: 'GET' },
    { ...deps, subjectAssertion: await createUoaSubjectAssertion(settings, scope, `${settings.authBaseUrl}/org`) })
  const parsed = StatusWire.safeParse(payload)
  if (!parsed.success || parsed.data.client_domain !== settings.sourceDomain || parsed.data.org_id !== externalOrgId) {
    throw new UoaOrgRequestUnavailableError('UOA_SSO_RESPONSE_INVALID')
  }
  const row = parsed.data
  return OrganizationSsoStatusSchema.parse({ version: 1, mode: 'uoa', enforcement: row.enforcement,
    canManage: row.capabilities.manage_sso, connections: row.connections.map(connection => ({
      id: connection.id, displayName: connection.display_name, protocol: connection.protocol, status: connection.status,
    })) })
}

export const createOrganizationSsoManagementContinuation = async (
  externalOrgId: string, identity: UoaSessionIdentity | undefined, deps: SsoDeps = {},
) => {
  const settings = settingsFor(deps)
  const scope = scopeFor(externalOrgId, identity)
  const payload = await requestUoaOrganization(settings,
    `/org/organisations/${encodeURIComponent(externalOrgId)}/sso/management-continuation`, { method: 'POST', body: {} },
    { ...deps, subjectAssertion: await createUoaSubjectAssertion(settings, scope, `${settings.authBaseUrl}/org`) })
  const parsed = ManagementWire.safeParse(payload)
  if (!parsed.success) throw new UoaOrgRequestUnavailableError('UOA_SSO_RESPONSE_INVALID')
  const url = new URL(parsed.data.management_url)
  const query = url.searchParams
  const expectedKeys = ['config_url', 'flow', 'management_org_id', 'code_challenge', 'code_challenge_method', 'state']
  if (url.origin !== new URL(settings.authBaseUrl).origin || url.pathname !== '/auth'
    || url.username || url.password || url.hash || [...query.keys()].length !== expectedKeys.length
    || expectedKeys.some(key => query.getAll(key).length !== 1)
    || query.get('config_url') !== settings.configUrl || query.get('flow') !== 'organisation_management'
    || query.get('management_org_id') !== externalOrgId || query.get('code_challenge_method') !== 'S256'
    || !/^[A-Za-z0-9_-]{43}$/.test(query.get('code_challenge') ?? '')
    || !/^[A-Za-z0-9_-]{43}$/.test(query.get('state') ?? '')) {
    throw new UoaOrgRequestUnavailableError('UOA_SSO_CONTINUATION_INVALID')
  }
  return OrganizationSsoManagementContinuationSchema.parse({
    managementUrl: url.toString(), expiresAt: parsed.data.expires_at,
  })
}
