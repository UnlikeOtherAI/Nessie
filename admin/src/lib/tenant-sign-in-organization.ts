import { createApiClient } from '@nessie/client-core'
import type { TenantHost } from '../facades/team/tenant-host'
import { getBaseUrl } from './api-client'
import { parseTenantReturn, readTenantReturn, rememberTenantReturn, TENANT_RETURN_PARAM } from './tenant-return'

/** Resolve the tenant again at launch, including a click before the return effect has settled. */
export const resolveTenantSignInOrganization = async (): Promise<string | undefined> => {
  const raw = new URLSearchParams(window.location.search).get(TENANT_RETURN_PARAM) ?? readTenantReturn()
  const target = parseTenantReturn(raw, window.location.origin)
  if (!target) return undefined
  const host = await createApiClient({ baseUrl: getBaseUrl(), token: null }).get<TenantHost>(
    `/api/hosts/resolve?host=${encodeURIComponent(target.hostname)}`,
  )
  if (!host.kind) return undefined
  rememberTenantReturn(target.href)
  return host.organisation.externalOrgId
}
