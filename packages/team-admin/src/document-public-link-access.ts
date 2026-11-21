import type { Prisma } from '@prisma/client'
import { knowledgeSpaceInTeamWhere } from '@nessie/db'
import {
  canReadKnowledgePageVersion, canReadSpace, canShareKnowledgePageWithPerson, loadSpaceViewer,
  knowledgeVersionCaption, mapSpace, mapVersion, pageSharedWithUser, readableKnowledgePageVersionsWhere,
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
export type PublicLinkPerson = PublicLinkTeam & { userId: string; actorContext?: AuthorizedActionContext }

export const documentPublicLinksAllowed = async (
  db: Prisma.TransactionClient, scope: PublicLinkTeam,
): Promise<boolean> => {
  const policy = await resolveScopedSetting(db, scope, DOCUMENT_PUBLIC_LINKS_SETTING_KEY)
  return (policy.value ?? DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING) === 'allowed'
}

export const publicLinkPageWhere = ({ organizationId, teamId }: PublicLinkTeam): Prisma.KnowledgePageWhereInput => ({
  organizationId,
  space: { organizationId, deletedAt: null, ...knowledgeSpaceInTeamWhere(teamId) },
})

export const publicLinkPageBlock = (page: PublicLinkPage): DocumentPublicLinkRead['blockedBy'] => {
  if (page.kind !== 'document' && page.kind !== 'file') return 'kind'
  if (page.sensitivityTier !== 'normal' || page.space.sensitivityTier !== 'normal'
    || page.privateToAgentId || page.space.privateToAgentId || page.deletedAt || page.status === 'archived') {
    return 'sensitivity'
  }
  return null
}

export const readPublicLinkPage = (db: Prisma.TransactionClient, scope: PublicLinkTeam, id: string) =>
  db.knowledgePage.findFirst({ where: { id, ...publicLinkPageWhere(scope) }, include: publicLinkPageInclude })

export const publicLinkPersonViewer = async (db: Prisma.TransactionClient, person: PublicLinkPerson) => {
  const { organizationId, teamId, userId, actorContext } = person
  const actor = actorContext?.actor ?? { actorType: 'user', actorId: userId }
  if (actorContext && (actor.actorType !== 'user' || actor.actorId !== userId
    || actorContext.tenant.organizationId !== organizationId || actorContext.tenant.teamId !== teamId
    || actorContext.actionContext.agentCredentialId || (actorContext.actionContext.effectiveUserId
      && actorContext.actionContext.effectiveUserId !== userId))) return null
  const uoaIdentity = actorContext?.actionContext.uoaIdentity
  const proof = uoaIdentity && actorContext ? await consumeActorHumanAuthority(db, actorContext) : null
  if (proof && proof.status !== 'allowed') return null
  const liveEntitlements = proof?.entitlements ?? await resolveLiveEntitlements(db, { organizationId, userId })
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

export const personCanSharePublicLink = (page: PublicLinkPage, reader: PublicLinkPersonViewer): boolean =>
  canShareKnowledgePageWithPerson(page.space, reader.actor)

export const personCanCreatePublicLink = async (
  db: Prisma.TransactionClient, page: PublicLinkPage, person: PublicLinkPerson, reader: PublicLinkPersonViewer,
): Promise<boolean> => {
  if (!personCanSharePublicLink(page, reader)) return false
  const actor = person.actorContext ?? AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: person.userId,
      roles: reader.viewer.organizationRole ? [reader.viewer.organizationRole] : [] },
    tenant: { organizationId: person.organizationId, teamId: person.teamId, projectId: page.projectId },
    actionContext: { requestId: page.id },
  })
  return (await checkPolicy(db, actor, 'knowledge_page', 'edit')).allowed
}

export const readPersonDocumentTitle = async (
  db: Prisma.TransactionClient, page: PublicLinkPage, reader: PublicLinkPersonViewer,
): Promise<string | null> => {
  const space = mapSpace({ ...page.space, ownerAgent: null })
  if (!canReadSpace(space, reader.viewer)
    && !(reader.viewer.team?.projectIds.has(page.projectId) && await pageSharedWithUser(db, {
      organizationId: page.organizationId, pageId: page.id, userId: reader.actor.actorId, minimum: 'view',
    }))) return null
  if (page._count.versions === 0 || await db.knowledgePage.findFirst({
    where: { id: page.id, ...readableKnowledgePageVersionsWhere(reader.disclosure) }, select: { id: true },
  })) return page.title
  const published = mapVersion(page.publishedVersion)
  return page.kind === 'document' && published?.body != null
    && canReadKnowledgePageVersion(published, reader.disclosure)
    ? knowledgeVersionCaption(published.body) : null
}
