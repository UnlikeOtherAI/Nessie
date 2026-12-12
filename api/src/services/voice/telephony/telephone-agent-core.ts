import { canReadKnowledgePageVersion, canReadSpace, createNativeKnowledgeProvider, loadSpaceViewer,
  readCanonicalAgentCore } from '@nessie/knowledge'
import { resolveDisclosureViewer, type FileService, type LiveEntitlements } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import type { TelephoneAdmission } from './uoa-telephone-service.js'

/** A live inbound admission grants one member's team, with no browser session or administrator role. */
export const readTelephoneAgentCore = async (prisma: PrismaClient, files: FileService,
  admission: Extract<TelephoneAdmission, { status: 'admitted' }>, userId: string, agentId: string) => {
  const organizationId = admission.organisationId
  const teamId = admission.teamId
  const liveEntitlements: LiveEntitlements = { kind: 'uoa', organizationId, userId, teamIds: [teamId],
    teamRoles: {}, organizationRole: 'member' }
  const viewer = await loadSpaceViewer(prisma, organizationId, { actorType: 'user', actorId: userId },
    { teamId, liveEntitlements })
  const provider = createNativeKnowledgeProvider(prisma)
  return readCanonicalAgentCore(prisma, files, { agentId, organizationId, authorize: async document => {
    const space = await provider.getSpace(organizationId, document.spaceId)
    if (!space || !canReadSpace(space, viewer)) throw new Error('Telephone agent instructions unavailable')
    const disclosure = await resolveDisclosureViewer(prisma, organizationId, userId, { teamId, liveEntitlements,
      requiredScopes: document.basisScopes })
    if (!canReadKnowledgePageVersion(document, disclosure)) throw new Error('Telephone agent instructions unavailable')
  } })
}
