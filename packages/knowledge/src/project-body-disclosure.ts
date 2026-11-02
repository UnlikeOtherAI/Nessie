import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, isProjectPublishedBodySharingHome, captureActorAuthorityReference,
  matchesActorAuthorityReference, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { channelInTeamWhere, projectInTeamWhere } from '@nessie/db'
import {
  assertDisclosureOriginalAuthor, DisclosureGrantError, prepareUoaEntitlementRead,
  prepareSavedActorAuthority, disclosureReaderActorOf, type PreparedSavedActorAuthority,
  resolveDisclosureViewer, resolveLiveEntitlementDecision, viewerSatisfiesBasis,
  type DisclosureViewer, type PreparedUoaEntitlementRead, type ResolveLiveEntitlementsDeps,
} from '@nessie/runtime'
import { canWriteSpace, loadSpaceViewer } from './access.js'
import { mapSpace, spaceInclude, versionInclude } from './native-mappers.js'
import { lockNativePage } from './native-page-lock.js'

type Db = PrismaClient | Prisma.TransactionClient
const fail = (message = 'Review the current published body before sharing it.', status = 409): never => {
  throw new DisclosureGrantError('DOCUMENT_BODY_DISCLOSURE_UNAVAILABLE', message, status)
}

/** Body-only identity; provenance is retained verbatim on the stored version. */
export const projectBodyDisclosurePins = (version: {
  body: string | null
  basisScopes: readonly { scopeType: string; scopeId: string }[]
  disclosureSources: readonly { sourceChannelId: string; sourceAuthorUserId: string | null }[]
}) => ({
  contentHash: createHash('sha256').update(JSON.stringify(version.body)).digest('hex'),
  basisHash: createHash('sha256').update(JSON.stringify({
    basis: version.basisScopes.map(scope => [scope.scopeType, scope.scopeId]).sort(),
    sources: version.disclosureSources.map(source => [source.sourceChannelId, source.sourceAuthorUserId]).sort(),
  })).digest('hex'),
})

const loadSubject = async (db: Db, organizationId: string, versionId: string, teamId: string) => {
  const version = await db.knowledgePageVersion.findFirst({ where: { id: versionId, page: {
    organizationId, deletedAt: null, status: { not: 'archived' }, kind: 'document',
    visibility: 'project', sensitivityTier: 'normal', privateToAgentId: null, userId: null,
    project: { ...projectInTeamWhere(teamId), deletedAt: null },
  } }, include: { ...versionInclude, page: { include: {
    space: { include: spaceInclude }, project: { select: { id: true, name: true } },
  } } } })
  if (!version || version.page.publishedVersionId !== versionId || version.body === null
    || version.bodyRef !== null || version.attachmentId !== null) return null
  const { space } = version.page
  if (!isProjectPublishedBodySharingHome(version.page, space)) return null
  return version
}
type Subject = NonNullable<Awaited<ReturnType<typeof loadSubject>>>
type Grantor = { organizationId: string; teamId: string; userId: string; uoaIdentity?: UoaSessionIdentity;
  sourceActor?: AuthorizedActionContext; authorizationOrigin?: unknown }
type PreparedAuthority = { proof: PreparedUoaEntitlementRead | null; grantor: Grantor;
  original?: PreparedSavedActorAuthority; origin?: unknown }

const prepareAuthority = async (
  db: PrismaClient, grantor: Grantor, deps: ResolveLiveEntitlementsDeps,
): Promise<PreparedAuthority> => {
  if (!Object.hasOwn(grantor, 'authorizationOrigin') && grantor.sourceActor
    && (grantor.sourceActor.actor.actorType !== 'user' || grantor.sourceActor.actionContext.agentId
      || grantor.sourceActor.actionContext.agentCredentialId)) {
    throw new DisclosureGrantError('DISCLOSURE_GRANT_REQUIRES_HUMAN',
      'Only a person can share a reviewed document body.', 403)
  }
  const organization = await db.organization.findUnique({ where: { id: grantor.organizationId },
    select: { externalOrgId: true } })
  if (organization?.externalOrgId) {
    const origin = Object.hasOwn(grantor, 'authorizationOrigin') ? grantor.authorizationOrigin : (grantor.sourceActor
      ? captureActorAuthorityReference(grantor.sourceActor) : null)
    return { grantor, proof: null, origin,
      original: await prepareSavedActorAuthority(db, { ...grantor, origin }, undefined, grantor.sourceActor) }
  }
  return { grantor, proof: await prepareUoaEntitlementRead(db, grantor, deps) }
}

/** Source existence/team/lifecycle is checked as well as the grantor's live membership. */
const assertCurrentSourceHomes = async (db: Db, subject: Subject, grantor: Grantor): Promise<void> => {
  const projects = [...new Set(subject.basisScopes
    .filter(scope => scope.scopeType === 'project').map(scope => scope.scopeId))]
  const channels = [...new Set([...subject.basisScopes.filter(scope => scope.scopeType === 'channel').map(scope => scope.scopeId),
    ...subject.disclosureSources.map(source => source.sourceChannelId)])]
  if (projects.length && (await db.project.count({ where: { id: { in: projects },
    organizationId: grantor.organizationId, ...projectInTeamWhere(grantor.teamId), deletedAt: null,
  } })) !== projects.length) {
    fail('A document source project is no longer available.', 403)
  }
  if (channels.length && (await db.channel.count({ where: { id: { in: channels }, deletedAt: null,
    organizationId: grantor.organizationId, ...channelInTeamWhere(grantor.teamId),
    OR: [{ projectId: null }, { project: { deletedAt: null } }],
  } })) !== channels.length) fail('A document source conversation is no longer available.', 403)
}

const assertAuthority = async (
  db: Db, subject: Subject, prepared: PreparedAuthority, deps: ResolveLiveEntitlementsDeps,
): Promise<void> => {
  const { grantor, proof } = prepared
  await assertCurrentSourceHomes(db, subject, grantor)
  const decision = prepared.original ? await prepared.original.consume(db, prepared.origin)
    : await resolveLiveEntitlementDecision(db, grantor, { ...deps, preparedUoaRead: proof })
  if (decision.status === 'unavailable' || decision.status === 'expired') return fail('Source access could not be checked. Try again shortly.', 503)
  if (decision.status !== 'allowed') return fail('Your current source access does not allow this share.', 403)
  const liveEntitlements = decision.entitlements
  const basis = [...subject.basisScopes, ...subject.disclosureSources.map(source => ({
    scopeType: 'channel', scopeId: source.sourceChannelId,
  }))]
  const viewer = await resolveDisclosureViewer(db, grantor.organizationId, grantor.userId, {
    liveEntitlements, teamId: grantor.teamId, requiredScopes: basis,
  })
  const spaceViewer = await loadSpaceViewer(db, grantor.organizationId,
    { actorType: 'user', actorId: grantor.userId }, { liveEntitlements, teamId: grantor.teamId })
  if (!viewerSatisfiesBasis(basis, viewer) || !viewerSatisfiesBasis([
    { scopeType: 'project', scopeId: subject.page.projectId },
  ], viewer) || !canWriteSpace(mapSpace(subject.page.space), spaceViewer)) {
    fail('You must still be able to read every source and manage this project document.', 403)
  }
  assertDisclosureOriginalAuthor(subject, grantor.userId)
}

export type ProjectBodyDisclosureReview = {
  pageId: string; versionId: string; versionNumber: number; projectId: string; projectName: string
  body: string; contentHash: string; basisHash: string; grantId: string | null
}

/** Exact review bytes are returned only to the currently entitled human publisher. */
export const reviewProjectBodyDisclosure = async (
  db: PrismaClient, input: Grantor & { pageId: string }, deps: ResolveLiveEntitlementsDeps = {},
): Promise<ProjectBodyDisclosureReview> => {
  const page = await db.knowledgePage.findFirst({ where: {
    id: input.pageId, organizationId: input.organizationId,
  }, select: { publishedVersionId: true } })
  const subject = page?.publishedVersionId
    ? await loadSubject(db, input.organizationId, page.publishedVersionId, input.teamId) : null
  if (!subject) return fail()
  await assertAuthority(db, subject, await prepareAuthority(db, input, deps), deps)
  const pins = projectBodyDisclosurePins(subject)
  const grant = await db.disclosureGrant.findFirst({ where: {
    knowledgeVersionId: subject.id, audienceKind: 'project', audienceId: subject.page.projectId,
    organizationId: input.organizationId, teamId: input.teamId, ...pins, revokedAt: null,
    grantedByUserId: input.userId,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  }, select: { id: true } })
  return { pageId: input.pageId, versionId: subject.id, versionNumber: subject.versionNumber,
    projectId: subject.page.projectId, projectName: subject.page.project.name, body: subject.body ?? '',
    ...pins, grantId: grant?.id ?? null }
}

/** Same revocable DisclosureGrant lifecycle as an explicitly shared derived message; no standing source grant. */
export const shareProjectBodyDisclosure = async (
  db: PrismaClient, input: Grantor & {
    pageId: string; versionId: string; projectId: string; contentHash: string; basisHash: string
  }, deps: ResolveLiveEntitlementsDeps = {},
): Promise<{ id: string }> => {
  const authority = await prepareAuthority(db, input, deps)
  return db.$transaction(async tx => {
    await lockNativePage(tx, input.organizationId, input.pageId)
    await tx.$queryRaw`SELECT s.id FROM knowledge_spaces s JOIN knowledge_pages p ON p.space_id = s.id
      WHERE p.id = ${input.pageId}::uuid FOR SHARE OF s`
    const subject = await loadSubject(tx, input.organizationId, input.versionId, input.teamId)
    if (!subject || subject.pageId !== input.pageId || subject.page.projectId !== input.projectId) return fail()
    const pins = projectBodyDisclosurePins(subject)
    if (pins.contentHash !== input.contentHash || pins.basisHash !== input.basisHash) return fail()
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${input.projectId}::uuid FOR SHARE`
    await assertAuthority(tx, subject, authority, deps)
    return tx.disclosureGrant.upsert({ where: { knowledgeVersionId_audienceKind_audienceId: {
      knowledgeVersionId: subject.id, audienceKind: 'project', audienceId: input.projectId,
    } }, create: { knowledgeVersionId: subject.id, organizationId: input.organizationId,
      audienceKind: 'project', audienceId: input.projectId, teamId: input.teamId,
      grantedByUserId: input.userId, ...pins,
      grantActorContext: (input.sourceActor
        ? captureActorAuthorityReference(input.sourceActor) as unknown as Prisma.InputJsonValue : Prisma.JsonNull),
    }, update: { ...pins, grantedByUserId: input.userId, revokedAt: null, expiresAt: null,
      grantActorContext: (input.sourceActor
        ? captureActorAuthorityReference(input.sourceActor) as unknown as Prisma.InputJsonValue : Prisma.JsonNull) },
      select: { id: true } })
  })
}

export type PublishedBodyDisclosure = { id: string; projectId: string; versionId: string }
export type PreparedBodyDisclosureRead = (db: Db, lock?: boolean) => Promise<PublishedBodyDisclosure | null>

/** Prepare the fresh grantor proof outside locks. Reuse that exact proof during final provider dispatch. */
export const preparePublishedBodyDisclosureRead = async (
  db: PrismaClient, input: { organizationId: string; versionId: string; viewer: DisclosureViewer },
  deps: ResolveLiveEntitlementsDeps = {},
): Promise<PreparedBodyDisclosureRead> => {
  const grant = await db.disclosureGrant.findFirst({ where: {
    organizationId: input.organizationId, knowledgeVersionId: input.versionId, audienceKind: 'project',
    revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
  } })
  const denied: PreparedBodyDisclosureRead = async () => null
  if (!grant?.teamId || input.viewer.kind === 'denied' || input.viewer.kind === 'autonomous'
    || input.viewer.teamId !== grant.teamId || !viewerSatisfiesBasis([
      { scopeType: 'project', scopeId: grant.audienceId },
    ], input.viewer)) return denied
  const authority = await prepareAuthority(db, { organizationId: input.organizationId,
    teamId: grant.teamId, userId: grant.grantedByUserId, authorizationOrigin: grant.grantActorContext,
    sourceActor: disclosureReaderActorOf(input.viewer) }, deps)
  const originalGrant = AuthorizedActionContextSchema.safeParse(grant.grantActorContext)
  return async (current, lock = false) => {
    if (lock) {
      await current.$queryRaw`SELECT p.id FROM projects p WHERE p.organization_id = ${input.organizationId}::uuid
        AND (p.id = ${grant.audienceId}::uuid OR p.id IN (SELECT scope_id
          FROM knowledge_page_version_basis_scopes WHERE version_id = ${input.versionId}::uuid AND scope_type = 'project')
        OR p.id IN (SELECT c.project_id FROM channels c WHERE c.id IN (
          SELECT scope_id FROM knowledge_page_version_basis_scopes
            WHERE version_id = ${input.versionId}::uuid AND scope_type = 'channel'
          UNION SELECT source_channel_id FROM knowledge_page_version_disclosure_sources
            WHERE version_id = ${input.versionId}::uuid))) ORDER BY p.id FOR SHARE`
      await current.$queryRaw`SELECT c.id FROM channels c WHERE c.organization_id = ${input.organizationId}::uuid
        AND c.id IN (SELECT scope_id FROM knowledge_page_version_basis_scopes
          WHERE version_id = ${input.versionId}::uuid AND scope_type = 'channel'
          UNION SELECT source_channel_id FROM knowledge_page_version_disclosure_sources
          WHERE version_id = ${input.versionId}::uuid) ORDER BY c.id FOR SHARE`
      await current.$queryRaw`SELECT id FROM disclosure_grants WHERE id = ${grant.id}::uuid FOR SHARE`
      // Local product memberships are mutable even while the UOA proof remains fresh.
      await current.$queryRaw`SELECT pm.id FROM project_members pm
        JOIN projects p ON p.id = pm.project_id
        WHERE pm.user_id = ${grant.grantedByUserId}::uuid AND p.organization_id = ${input.organizationId}::uuid
          AND (p.id = ${grant.audienceId}::uuid OR p.id IN (SELECT scope_id
            FROM knowledge_page_version_basis_scopes WHERE version_id = ${input.versionId}::uuid AND scope_type = 'project'))
        ORDER BY pm.id FOR SHARE OF pm`
      await current.$queryRaw`SELECT cm.id FROM channel_members cm JOIN channels c ON c.id = cm.channel_id
        WHERE cm.user_id = ${grant.grantedByUserId}::uuid AND c.organization_id = ${input.organizationId}::uuid
          AND c.id IN (SELECT scope_id FROM knowledge_page_version_basis_scopes
            WHERE version_id = ${input.versionId}::uuid AND scope_type = 'channel'
            UNION SELECT source_channel_id FROM knowledge_page_version_disclosure_sources
            WHERE version_id = ${input.versionId}::uuid)
        ORDER BY cm.id FOR SHARE OF cm`
      if (!authority.original) await current.$queryRaw`SELECT id FROM organization_members
        WHERE user_id = ${grant.grantedByUserId}::uuid AND organization_id = ${input.organizationId}::uuid FOR SHARE`
    }
    const active = await current.disclosureGrant.findFirst({ where: {
      id: grant.id, revokedAt: null, grantedByUserId: grant.grantedByUserId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    } })
    const subject = await loadSubject(current, input.organizationId, input.versionId, grant.teamId ?? '')
    if (!active || !subject || active.audienceId !== subject.page.projectId
      || (grant.grantActorContext != null || active.grantActorContext != null)
      && (!originalGrant.success
        || !matchesActorAuthorityReference(active.grantActorContext, originalGrant.data))) return null
    const pins = projectBodyDisclosurePins(subject)
    if (active.contentHash !== pins.contentHash || active.basisHash !== pins.basisHash) return null
    try { await assertAuthority(current, subject, authority, deps) }
    catch (error) {
      if (error instanceof DisclosureGrantError && error.status === 403) return null
      throw error
    }
    return { id: active.id, projectId: subject.page.projectId, versionId: subject.id }
  }
}
