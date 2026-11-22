import type { Prisma } from '@prisma/client'
import { localOnlyGateMode, localAdminOrigin } from '@nessie/config'
import { DEFAULT_TEAM_INTERFACE, DOCUMENT_PUBLIC_LINK_PATHS } from '@nessie/schemas'
import { readUoaOrganisationInterface } from './team-interface.js'
import { resolveUoaOrgAddress } from './uoa-org-provisioning.js'

const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export const documentPublicAdminOrigin = (): string | null => {
  const mode = localOnlyGateMode()
  const configured = process.env.NESSIE_ADMIN_PUBLIC_URL ?? process.env.NESSIE_ADMIN_ORIGIN
    ?? (mode === 'local' ? localAdminOrigin() : undefined)
  if (!configured || !URL.canParse(configured)) return null
  const { origin, protocol } = new URL(configured)
  return protocol === 'https:' || (mode === 'local' && protocol === 'http:') ? origin : null
}

export const resolveDocumentPublicOrigin = async (
  db: Prisma.TransactionClient, externalOrgId: string | null,
): Promise<string | null> => {
  const baseDomain = process.env.NESSIE_TEAM_HOST_BASE_DOMAIN?.trim().toLowerCase().replace(/^\.+|\.+$/g, '')
  if (baseDomain && externalOrgId
    && await readUoaOrganisationInterface(db, externalOrgId) === DEFAULT_TEAM_INTERFACE) {
    const address = await resolveUoaOrgAddress({ orgId: externalOrgId })
    return address && dnsLabel.test(address.orgSlug) && baseDomain.split('.').every(label => dnsLabel.test(label))
      ? new URL('https://' + address.orgSlug + '.' + baseDomain).origin : null
  }
  return documentPublicAdminOrigin()
}

export const sharedDocumentBrand = (
  token: string,
  organization: { id: string; name: string | null; logoAttachmentId: string | null; externalOrgId: string | null },
): { organizationName: string | null; organizationLogoUrl: string | null } => ({
  organizationName: organization.externalOrgId ? null : organization.name,
  organizationLogoUrl: !organization.externalOrgId && organization.logoAttachmentId
    ? DOCUMENT_PUBLIC_LINK_PATHS.logo(token) : null,
})
