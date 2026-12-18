import type { PrismaClient } from '@prisma/client'
import type { NessieSupportReporter } from '@nessie/schemas'

import { nessieSupportTeamId } from './comms-nessie-support-intake.js'
import { resolveUoaTeamAddress } from './uoa-org-provisioning.js'
import { UoaRosterRejectedError, UoaRosterUnavailableError } from './uoa-org-request.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'

type ReporterLink = {
  sourceOrganizationId: string
  sourceTeamId: string
  sourceUserId: string
  uoaSubject: string | null
}

/** Read display fields for a reporter from an admitted Nessie Support link. */
export const readNessieSupportReporter = async (
  prisma: Pick<PrismaClient, 'organization' | 'team' | 'user'>,
  endpointTeamId: string,
  link: ReporterLink,
): Promise<Omit<NessieSupportReporter, 'provenance'>> => {
  const unknown = { name: null, email: null, teamName: null, organizationName: null }
  if (endpointTeamId !== nessieSupportTeamId()) return unknown
  const organization = await prisma.organization.findUnique({
    where: { id: link.sourceOrganizationId }, select: { externalOrgId: true },
  })
  if (!organization) return unknown
  if (!organization.externalOrgId) {
    if (link.uoaSubject) return unknown
    const person = await prisma.user.findFirst({
      where: { id: link.sourceUserId, uoaSub: null }, select: { displayName: true, email: true },
    })
    if (!person) return unknown
    const team = await prisma.team.findFirst({
      where: { id: link.sourceTeamId, project: { organizationId: link.sourceOrganizationId } },
      select: { name: true, project: { select: { organization: { select: { name: true } } } } },
    })
    return { name: person.displayName, email: person.email, teamName: team?.name ?? null,
      organizationName: team?.project.organization.name ?? null }
  }

  const subject = link.uoaSubject
  if (!subject) return unknown
  const team = await prisma.team.findFirst({
    where: { id: link.sourceTeamId, externalOrgId: organization.externalOrgId,
      project: { organizationId: link.sourceOrganizationId } },
    select: { externalTeamId: true },
  })
  if (!team?.externalTeamId) return unknown
  // The support grant covers this reporter only. UOA authorizes the product's
  // read in the source team and remains the authority on live membership.
  const binding = { externalOrgId: organization.externalOrgId, externalTeamId: team.externalTeamId }
  const roster = await listTeamMembers(binding, { subjectIds: [subject], status: 'ACTIVE', includeGuests: true, limit: 1 },
    {}, true).catch((error: unknown) => {
    if (error instanceof UoaRosterRejectedError && error.statusCode === 404) return null
    throw error
  })
  if (!roster) return unknown
  if (roster.meta.hasMore || roster.items.length > 1 || roster.items.some((person) => person.uoaSub !== subject)) {
    throw new UoaRosterUnavailableError('The reporter directory response did not match the requested subject.')
  }
  const person = roster.items[0]
  if (!person) return unknown
  const address = await resolveUoaTeamAddress({ teamId: team.externalTeamId })
  return { name: person.displayName ?? null, email: person.email ?? null,
    teamName: address?.teamName || null, organizationName: address?.orgName || null }
}
