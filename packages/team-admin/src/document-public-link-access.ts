import type { Prisma } from '@prisma/client'
import { knowledgeSpaceInTeamWhere } from '@nessie/db'
import {
  canReadSpace, canShareKnowledgePageWithPerson, canWriteSpace, isPersonalKnowledgeSpace, loadSpaceViewer,
  mapPage, mapSpace, pageSharedWithUser, projectReadableKnowledgePage, readableKnowledgePageVersionsWhere,
    sharesReachProject,
} from '@nessie/knowledge'
import {
  consumeActorHumanAuthority, liveEntitlementsMatchReader, resolveDisclosureViewer,
  resolveLiveEntitlements, resolveScopedSetting,
} from '@nessie/runtime'
import {
  AuthorizedActionContextSchema, DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING, DOCUMENT_PUBLIC_LINKS_SETTING_KEY,
  type AuthorizedActionContext, type DocumentPublicLinkRead,
} from '@nessie/schemas'
import { publicLinkPageInclude, type PublicLinkPage } from './document-public-link-content.js'
import { checkPolicy } from './policy-check.js'

export type PublicLinkTeam = { organizationId: string; teamId: string }
export type PublicLinkPerson = PublicLinkTeam & { userId: string; actorContext: AuthorizedActionContext }
export type PublicLinkReader = PublicLinkTeam & { userId: string; actorContext?: AuthorizedActionContext }

export const documentPublicLinksAllowed = async (
  db: Prisma.TransactionClient, scope: PublicLinkTeam,
): Promise<boolean> => {
  const policy = await resolveScopedSetting(db, scope, DOCUMENT_PUBLIC_LINKS_SETTING_KEY)
  return (policy.value ?? DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING) === 'allowed'
}

export const publicLinkPageWhere = ({ organizationId, teamId }: PublicLinkTeam): Prisma.KnowledgePageWhereInput => ({
  organizationId,
  space: { organizationId, deletedAt: null, ...knowledgeSpaceInTeamWhere(teamId, null) },
})

export const publicLinkPageBlock = (page: PublicLinkPage): DocumentPublicLinkRead['blockedBy'] => {
  if (page.coreDocumentFor || (page.space.ownerAgentId && ['identity', 'working_rules'].includes(page.documentRole))) {
    return 'sensitivity'
  }
  if (page.kind !== 'document' && page.kind !== 'file') return 'kind'
  if (page.sensitivityTier !== 'normal' || page.space.sensitivityTier !== 'normal'
    || page.privateToAgentId || page.space.privateToAgentId || page.deletedAt || page.status === 'archived') {
    return 'sensitivity'
  }
  return null
}

export const readPublicLinkPage = (db: Prisma.TransactionClient, scope: PublicLinkTeam, id: string) =>
  db.knowledgePage.findFirst({ where: { id, ...publicLinkPageWhere(scope) }, include: publicLinkPageInclude })

export const publicLinkPersonViewer = async (
  db: Prisma.TransactionClient, person: PublicLinkReader, access: 'read-or-revoke' | 'create' = 'create',
) => {
  const { organizationId, teamId, userId, actorContext } = person
  const actor = actorContext?.actor ?? { actorType: 'user', actorId: userId }
  if (actorContext && (actor.actorType !== 'user' || actor.actorId !== userId
    || actorContext.tenant.organizationId !== organizationId || actorContext.tenant.teamId !== teamId
    || actorContext.actionContext.machinePurpose
    || (actorContext.actionContext.agentCredentialId && access === 'create')
    || (actorContext.actionContext.effectiveUserId
      && actorContext.actionContext.effectiveUserId !== userId))) return null
  const organization = await db.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization || (organization.externalOrgId && !actorContext?.actionContext.uoaIdentity)) return null
  const proof = organization.externalOrgId && actorContext ? await consumeActorHumanAuthority(db, actorContext) : null
  if (organization.externalOrgId && (proof?.status !== 'allowed' || proof.entitlements.kind !== 'uoa')) return null
  const liveEntitlements = proof?.status === 'allowed'
    ? proof.entitlements : await resolveLiveEntitlements(db, { organizationId, userId })
  if (!liveEntitlementsMatchReader(liveEntitlements, organizationId, userId, teamId)) return null
  if (liveEntitlements.kind === 'local' && !await db.teamMember.findFirst({
    where: { teamId, userId, team: { systemManaged: false, project: { organizationId } } },
    select: { userId: true },
  })) return null
  const [viewer, disclosure] = await Promise.all([
    loadSpaceViewer(db, organizationId, { actorType: 'user', actorId: userId }, { teamId, liveEntitlements }),
    resolveDisclosureViewer(db, organizationId, userId, { teamId, liveEntitlements,
      ...(actorContext ? { sourceActor: actorContext } : {}) }),
  ])
  return viewer.baseEntitled === false || disclosure.kind === 'denied' ? null : { actor, viewer, disclosure }
}

export type PublicLinkPersonViewer = NonNullable<Awaited<ReturnType<typeof publicLinkPersonViewer>>>

const mappedSpace = (page: PublicLinkPage) => mapSpace({ ...page.space, ownerAgent: null })

const personMayEditSpace = (page: PublicLinkPage, reader: PublicLinkPersonViewer): boolean =>
  isPersonalKnowledgeSpace(page.space)
    ? canShareKnowledgePageWithPerson(page.space, reader.actor)
    : canWriteSpace(mappedSpace(page), reader.viewer)

export const personCanCreatePublicLink = async (
  db: Prisma.TransactionClient, page: PublicLinkPage, person: PublicLinkReader, reader: PublicLinkPersonViewer,
): Promise<boolean> => {
  if (!personMayEditSpace(page, reader)) return false
  const visible = await readPersonDocument(db, page, reader)
  if (!visible || (!isPersonalKnowledgeSpace(page.space) && visible.publishedReadOnly)) return false
  const actor = person.actorContext ?? AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: person.userId,
      roles: reader.viewer.organizationRole ? [reader.viewer.organizationRole] : [] },
    tenant: { organizationId: person.organizationId, teamId: person.teamId, projectId: page.projectId },
    actionContext: { requestId: page.id },
  })
  return (await checkPolicy(db, actor, 'knowledge_page', 'edit')).allowed
}

export const readPersonDocument = async (
  db: Prisma.TransactionClient, page: PublicLinkPage, reader: PublicLinkPersonViewer,
) => {
  const space = mappedSpace(page)
  if (!canReadSpace(space, reader.viewer)
    && !(reader.viewer.team && sharesReachProject(reader.viewer.team, page.projectId) && await pageSharedWithUser(db, {
      organizationId: page.organizationId, pageId: page.id, userId: reader.actor.actorId, minimum: 'view',
    }))) return null
  const allVersionsReadable = page._count.versions === 0 || Boolean(await db.knowledgePage.findFirst({
    where: { id: page.id, ...readableKnowledgePageVersionsWhere(reader.disclosure) }, select: { id: true },
  }))
  return projectReadableKnowledgePage(mapPage(page), allVersionsReadable, reader.disclosure)
}
