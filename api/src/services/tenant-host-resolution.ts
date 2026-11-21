import type { PrismaClient } from '@prisma/client'
import { interfaceAppOfHost } from '../lib/family-origin.js'
import { organisationHasTenantHost } from './team-app-address.js'
import { parseTenantHost } from './tenant-host-parser.js'
import { resolveUoaOrgHost, type UoaRosterDeps } from './uoa-org-roster.js'

/** Resolve a tenant address to its organisation, retaining unrecognised tenant addresses. */
export const resolveTenantHostOrganisation = async (
  prisma: Pick<PrismaClient, 'scopedSetting' | 'team'>,
  input: { host: string; teamHostBaseDomain: string | undefined },
  rosterDeps: UoaRosterDeps,
) => {
  const host = !interfaceAppOfHost(input.host) && parseTenantHost(input.host, input.teamHostBaseDomain)
  if (!host) return null
  const resolved = await resolveUoaOrgHost({ orgSlug: host.orgSlug }, rosterDeps)
  // A generated family label resolves the same way as an unknown label.
  const organisation = resolved && await organisationHasTenantHost(prisma, resolved.externalOrgId) ? resolved : null
  return { kind: host.kind, organisation }
}
