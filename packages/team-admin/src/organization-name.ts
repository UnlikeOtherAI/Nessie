import { resolveUoaOrgAddress } from './uoa-org-provisioning.js'
import { UoaRosterUnavailableError, type UoaRosterDeps } from './uoa-org-request.js'

export const ORGANIZATION_NAME_FRESH_MS = 60_000
export const ORGANIZATION_NAME_CACHE_LIMIT = 1_000

type Binding = { externalOrgId: string | null; name: string | null }
type Entry = { name: string; expiresAt: number }

/** Names are display data. This cache never answers an entitlement question. */
export const createOrganizationNameReader = (
  load: (externalOrgId: string) => Promise<string>,
  now: () => number = Date.now,
) => {
  const cache = new Map<string, Entry>()
  const pending = new Map<string, Promise<string>>()
  return {
    invalidate(externalOrgId: string): void {
      cache.delete(externalOrgId)
      pending.delete(externalOrgId)
    },
    async read(organization: Binding): Promise<string> {
      if (!organization.externalOrgId) {
        if (!organization.name) throw new Error('Local organisation has no name')
        return organization.name
      }
      const id = organization.externalOrgId
      const entry = cache.get(id)
      if (entry && entry.expiresAt > now()) {
        cache.delete(id)
        cache.set(id, entry)
        return entry.name
      }
      cache.delete(id)
      const existing = pending.get(id)
      if (existing) return existing
      if (pending.size >= ORGANIZATION_NAME_CACHE_LIMIT) {
        throw new UoaRosterUnavailableError('Organisation name reader is busy')
      }
      const request = Promise.resolve().then(() => load(id)).then((name) => {
        if (!name.trim()) throw new UoaRosterUnavailableError('UOA organisation name is unavailable')
        if (pending.get(id) === request) {
          cache.set(id, { name, expiresAt: now() + ORGANIZATION_NAME_FRESH_MS })
          while (cache.size > ORGANIZATION_NAME_CACHE_LIMIT) {
            const oldest = cache.keys().next().value
            if (oldest !== undefined) cache.delete(oldest)
          }
        }
        return name
      }).finally(() => {
        if (pending.get(id) === request) pending.delete(id)
      })
      pending.set(id, request)
      return request
    },
  }
}

const reader = createOrganizationNameReader(async (externalOrgId) => {
  const address = await resolveUoaOrgAddress({ orgId: externalOrgId })
  if (!address?.orgName) throw new UoaRosterUnavailableError('UOA organisation name is unavailable')
  return address.orgName
})

export const invalidateOrganizationName = (externalOrgId: string): void => reader.invalidate(externalOrgId)

/** Domain-authorized UOA read: only tenants of this product's client domain. */
export const readOrganizationName = async (organization: Binding, deps?: UoaRosterDeps): Promise<string> => {
  if (!deps || Object.keys(deps).length === 0) return reader.read(organization)
  if (!organization.externalOrgId) return reader.read(organization)
  const address = await resolveUoaOrgAddress({ orgId: organization.externalOrgId }, deps)
  if (!address?.orgName) throw new UoaRosterUnavailableError('UOA organisation name is unavailable')
  return address.orgName
}
