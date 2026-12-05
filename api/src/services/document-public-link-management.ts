import type { PrismaClient } from '@prisma/client'
import {
  DocumentPublicLinkReadSchema, DocumentPublicLinkListItemSchema, type AuthorizedActionContext,
  type DocumentPublicLinkListItem, type DocumentPublicLinkRead,
} from '@nessie/schemas'
import {
  listDocumentPublicLinks, readDocumentPublicLink, revokeDocumentPublicLink, type PublicLinkError,
} from '@nessie/team-admin/document-public-links'
import { z } from 'zod'

import { checkPolicy } from './policy.js'
import { resolveOrganizationAdministrationAccess } from './uoa-organization-administration.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'

const linkFailures: Record<PublicLinkError['code'], [number, string]> = {
  DOCUMENT_PUBLIC_LINK_NOT_FOUND: [404, 'Document not found.'],
  DOCUMENT_PUBLIC_LINK_FORBIDDEN: [403, 'You do not have access to share this document.'],
  DOCUMENT_PUBLIC_LINK_POLICY: [403, 'Sharing documents by link is turned off.'],
  DOCUMENT_PUBLIC_LINK_EXISTS: [409, 'A download link already exists. Open sharing to manage it.'],
  DOCUMENT_PUBLIC_LINK_KIND: [409, 'This type of document cannot be shared by link.'],
  DOCUMENT_PUBLIC_LINK_SENSITIVITY: [409, 'This document is unavailable for link sharing.'],
}

export type SharingRefusal = { status: number; code: string; error: string }

export const publicLinkRefusal = ({ code }: PublicLinkError): SharingRefusal => {
  const [status, error] = linkFailures[code]
  return { status, code, error }
}

export const sharingAdministrationUnavailable = {
  status: 503, code: 'UOA_ORGANIZATION_ACCESS_UNAVAILABLE',
  error: 'UnlikeOtherAI could not confirm organisation administrator access. Try again shortly.',
} as const

export const sharingAdministration = async (
  prisma: PrismaClient, actorContext: AuthorizedActionContext, rosterDeps: UoaRosterDeps,
) => {
  const { organizationId } = actorContext.tenant
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization) return 'missing'
  const membership = organization.externalOrgId ? null : await prisma.organizationMember.findFirst({
    where: { organizationId, userId: actorContext.actor.actorId, deactivatedAt: null }, select: { role: true },
  })
  const access = await resolveOrganizationAdministrationAccess(
    { actorContext, localRole: membership?.role ?? null, organization }, rosterDeps,
  )
  return access.status
}

export type SharingPerson = {
  organizationId: string
  teamId: string
  userId: string
  actorContext: AuthorizedActionContext
}

export const documentSharingPerson = (actorContext: AuthorizedActionContext): SharingPerson | SharingRefusal => {
  const { organizationId, teamId } = actorContext.tenant
  const { actorType, actorId: userId } = actorContext.actor
  const { effectiveUserId, machinePurpose } = actorContext.actionContext
  if (actorType !== 'user' || machinePurpose || (effectiveUserId && effectiveUserId !== userId)) {
    return publicLinkRefusal({ code: 'DOCUMENT_PUBLIC_LINK_FORBIDDEN' })
  }
  if (!teamId) return publicLinkRefusal({ code: 'DOCUMENT_PUBLIC_LINK_NOT_FOUND' })
  return { organizationId, teamId, userId, actorContext }
}

export const readDocumentSharing = async (
  prisma: PrismaClient, person: SharingPerson, pageId: string,
): Promise<DocumentPublicLinkRead | SharingRefusal> => {
  const decision = await checkPolicy(prisma, person.actorContext, 'knowledge_page', 'read')
  if (!decision.allowed) {
    return { status: 403, code: 'POLICY_DENIED', error: `Knowledge base access denied: ${decision.reasonCode}` }
  }
  const result = await readDocumentPublicLink(prisma, person, pageId)
  return 'code' in result ? publicLinkRefusal(result) : DocumentPublicLinkReadSchema.parse(result)
}

export const stopDocumentSharing = async (
  prisma: PrismaClient, person: SharingPerson, pageId: string, rosterDeps: UoaRosterDeps,
  request?: Parameters<typeof revokeDocumentPublicLink>[4],
): Promise<{ pageId: string; revoked: true } | SharingRefusal> => {
  let result = await revokeDocumentPublicLink(prisma, person, pageId, false, request)
  if (result?.code === 'DOCUMENT_PUBLIC_LINK_FORBIDDEN') {
    const standing = await sharingAdministration(prisma, person.actorContext, rosterDeps)
    if (standing === 'unavailable') return sharingAdministrationUnavailable
    if (standing === 'allowed') result = await revokeDocumentPublicLink(prisma, person, pageId, true, request)
  }
  return result ? publicLinkRefusal(result) : { pageId, revoked: true }
}

export const listDocumentSharing = async (
  prisma: PrismaClient, person: SharingPerson, rosterDeps: UoaRosterDeps,
): Promise<{ links: DocumentPublicLinkListItem[] } | SharingRefusal> => {
  const standing = await sharingAdministration(prisma, person.actorContext, rosterDeps)
  if (standing === 'unavailable') return sharingAdministrationUnavailable
  if (standing !== 'allowed') return publicLinkRefusal({ code: 'DOCUMENT_PUBLIC_LINK_FORBIDDEN' })
  return { links: z.array(DocumentPublicLinkListItemSchema).parse(await listDocumentPublicLinks(prisma, person)) }
}
