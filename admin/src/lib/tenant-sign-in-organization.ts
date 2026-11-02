import { resolveTenantHost } from './tenant-host'
import { parseTenantReturn, readTenantReturn, rememberTenantReturn, TENANT_RETURN_PARAM } from './tenant-return'

/** Resolve the tenant again at launch, including a click before the return effect has settled. */
export const resolveTenantSignInOrganization = async (): Promise<string | undefined> => {
  const raw = new URLSearchParams(window.location.search).get(TENANT_RETURN_PARAM) ?? readTenantReturn()
  const target = parseTenantReturn(raw, window.location.origin)
  if (!target) return undefined
  const host = await resolveTenantHost(target.hostname)
  if (!host.kind) return undefined
  rememberTenantReturn(target.href)
  return host.organisation.externalOrgId
}
