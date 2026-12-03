import { agentInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import { isAdminRole, parseProjectId } from '@nessie/schemas'
import type { FastifyReply, FastifyRequest } from 'fastify'
import {
  allKnowledgePageVersionsReadable,
  readableKnowledgePage,
  readablePageTree,
  buildNativeSourceRef,
  buildSpaceSourceRef,
  canReadKnowledgePageVersion,
  canReadSpace,
  canWriteSpace,
  createNativeKnowledgeProvider,
  isAgentCoreDocumentPage,
  isSpaceInViewerTeam,
  loadSpaceViewer,
  pageAncestorPaths,
  viewerHoldsPageShare,
  type KnowledgePageRecord,
  type KnowledgePageVersionRecord,
  type KnowledgeProvider,
  type KnowledgeSpaceRecord,
  type SpaceViewer,
  type SpaceViewerPrincipal,
} from '@nessie/knowledge'
import { AgentEditAuthorityError, assertAgentFieldAuthority } from '@nessie/runtime'
import { resolveDisclosureViewer, resolveLiveEntitlements, type DisclosureViewer } from '@nessie/runtime'
import { KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import type {
  AuthorizedActionContext,
  KnowledgeSpaceResponse,
  PaginationMeta,
  PolicyAction,
  PolicyDecision,
  PolicyResourceType,
} from '@nessie/schemas'
import { sendApiError } from '../lib/api.js'
import { enterKnowledgeInferenceActorContext } from '../services/knowledge-inference-origin.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import { checkPolicy } from '../services/policy.js'
import { apiKnowledgeProviderOptions } from './knowledge-provider-options.js'
import type { RouteDeps } from './types.js'
import { projectResearchReader, type ResearchReaderProjection } from './knowledge-research-projection.js'

// Shared knowledge-base access/envelope helpers used by both the page routes
// (knowledge-base.ts) and the annotation routes (knowledge-comments.ts), so the
// two-layer access model (coarse policy gate + per-space canRead/canWrite) and
// the response envelope stay identical across them.
export type KnowledgeRouteDeps = RouteDeps & {
  waitForPresenceReplies?: (windowMs: number) => Promise<void>
  knowledgeProvider?: KnowledgeProvider
  // Tests may supply these exact runtime seams to verify request-local proof
  // reuse without performing a live UOA request.
  resolveDisclosureViewer?: typeof resolveDisclosureViewer
  resolveLiveEntitlements?: typeof resolveLiveEntitlements
}

export const policyTrace = (decision: PolicyDecision): string[] => [
  `decision:${decision.reasonCode}`,
  `source:${decision.policySource}`,
  ...(decision.policyRuleId ? [`rule:${decision.policyRuleId}`] : []),
]

export const visibilityReason = (
  record: { sensitivityTier?: string; visibility?: string },
  decision: PolicyDecision,
): string =>
  `${record.visibility ?? 'unknown'} visibility, ${record.sensitivityTier ?? 'normal'} sensitivity, ${decision.reasonCode}`

const pageVersionRef = (page: KnowledgePageRecord): string | null =>
  page.publishedVersion?.id ?? page.latestVersion?.id ?? page.publishedVersionId

export const canManageKnowledgeSpaceAccess = (
  space: Pick<KnowledgeSpaceRecord, 'createdBy'>,
  actorContext: AuthorizedActionContext,
  viewer: SpaceViewer,
): boolean =>
  actorContext.actor.actorType === 'service'
  || (
    actorContext.actor.actorType === 'user'
    && (
      isAdminRole(viewer.organizationRole)
      || actorContext.actor.actorId === space.createdBy
    )
  )

// Project membership/binding is the entitlement for creating or provisioning
// project-scoped document resources. A caller's session project is incidental;
// this check uses the viewer assembled for the active organization instead.
export const canViewerReachProject = (viewer: SpaceViewer, projectId: string): boolean =>
  viewer.bypass
  || (
    // A project of another team is never reachable, whatever the membership.
    viewer.team?.projectIds.has(projectId) === true
    && (viewer.agent ? viewer.agent.projectIds.has(projectId) : viewer.projectIds.has(projectId))
  )

export const attachSpaceEnvelope = (
  space: KnowledgeSpaceRecord,
  decision: PolicyDecision,
  viewer: SpaceViewer,
  actorContext: AuthorizedActionContext,
): KnowledgeSpaceResponse => KnowledgeSpaceResponseSchema.parse({
  ...space,
  // ownerAgentId is landing in the domain record + native mapper on the
  // sibling implementation branch. Keep the API contract exact in this
  // independently buildable branch; the value becomes live automatically
  // when that mapper supplies it.
  ownerAgentId:
    'ownerAgentId' in space && typeof space.ownerAgentId === 'string'
      ? space.ownerAgentId
      : null,
  canWrite: canWriteSpace(space, viewer),
  canManageAccess: canManageKnowledgeSpaceAccess(space, actorContext, viewer),
  policyChainTrace: policyTrace(decision),
  sourceRef: buildSpaceSourceRef(space.id),
  visibilityReason: visibilityReason(space, decision),
})

export type PageEnvelope = KnowledgePageRecord & {
  researchReader: ResearchReaderProjection | null
  policyChainTrace: string[]
  sourceRef: string
  visibilityReason: string
}

export const attachPageEnvelope = (
  page: KnowledgePageRecord,
  decision: PolicyDecision,
): PageEnvelope => ({
  ...page,
  researchReader: projectResearchReader(page),
  policyChainTrace: policyTrace(decision),
  sourceRef: buildNativeSourceRef(page.id, pageVersionRef(page)),
  visibilityReason: visibilityReason(page, decision),
})

export const requireKnowledgePolicy = async (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
  reply: FastifyReply,
  resourceType: PolicyResourceType,
  action: PolicyAction,
): Promise<PolicyDecision | null> => {
  const decision = await checkPolicy(deps.prisma, actorContext, resourceType, action)
  if (!decision.allowed) {
    sendApiError(reply, 403, 'POLICY_DENIED', `Knowledge base access denied: ${decision.reasonCode}`)
    return null
  }
  return decision
}

/** A person who owns a team agent can publish its ordinary notebook pages by default. */
export const agentDocumentPublicationPolicy = async (
  deps: KnowledgeRouteDeps,
  actorContext: AuthorizedActionContext,
  provider: KnowledgeProvider,
  page: KnowledgePageRecord,
): Promise<PolicyDecision | null> => {
  if (actorContext.actor.actorType !== 'user') return null
  const { prisma } = deps
  const { organizationId } = actorContext.tenant
  const space = await provider.getSpace(organizationId, page.spaceId)
  if (!space?.ownerAgentId) return null
  const ownerAgent = await prisma.agent.findFirst({
    where: {
      id: space.ownerAgentId,
      organizationId,
      ...agentInTeamWhere(selectedTeamIdOf(actorContext.tenant)),
      ownerUserId: actorContext.actor.actorId,
      parentAgentId: null,
      systemManaged: false,
      deletedAt: null,
    },
    select: { id: true },
  })
  if (!ownerAgent || await isAgentCoreDocumentPage(prisma, page.id)) return null

  // Include policies on the destination notebook's agent and storage project.
  // A missing allow is the only outcome for which ownership supplies a default.
  const decision = await checkPolicy(prisma, {
    ...actorContext,
    tenant: { ...actorContext.tenant, projectId: parseProjectId(page.projectId) },
  }, 'knowledge_page', 'approve', { agentId: ownerAgent.id })
  return decision.reasonCode === 'NO_MATCHING_ALLOW'
    ? { allowed: true, policySource: 'agent_document_owner', reasonCode: 'ALLOWED' }
    : decision
}

export const requireProjectId = (
  actorContext: AuthorizedActionContext,
  bodyProjectId: string | undefined,
  reply: FastifyReply,
): string | null => {
  const projectId = bodyProjectId ?? actorContext.tenant.projectId
  if (!projectId) {
    sendApiError(reply, 400, 'PROJECT_REQUIRED', 'Knowledge base actions require a projectId')
    return null
  }
  return projectId
}

export const actorAuthorType = (actorContext: AuthorizedActionContext): 'user' | 'agent' =>
  actorContext.actor.actorType === 'agent' ? 'agent' : 'user'

export const requestIds = (request: FastifyRequest) => ({
  ipAddress: request.ip,
  userAgent: request.headers['user-agent'],
})

// The provider owns both cursor directions. This adapter preserves its opaque
// cursors rather than manufacturing a previous cursor that the provider cannot
// actually fetch backwards.
export const toKnowledgePaginationMeta = (
  providerMeta: {
    cursor: string | null
    hasMore: boolean
    previousCursor?: string | null
    total?: number
  },
): PaginationMeta => ({
  hasMore: providerMeta.hasMore,
  nextCursor: providerMeta.cursor,
  prevCursor: providerMeta.previousCursor ?? null,
  ...(providerMeta.total === undefined ? {} : { total: providerMeta.total }),
})

// Bundles the provider plus the per-space access helpers, closing over the
// route deps once. Both route modules destructure exactly what they need.
export const createKnowledgeAccess = (deps: KnowledgeRouteDeps) => {
  const { prisma } = deps
  const resolveLive = deps.resolveLiveEntitlements ?? resolveLiveEntitlements
  const resolveViewer = deps.resolveDisclosureViewer ?? resolveDisclosureViewer
  const provider = deps.knowledgeProvider ?? createNativeKnowledgeProvider(prisma, apiKnowledgeProviderOptions(deps))

  // Build the live organization proof once, then reuse it for the document
  // basis and ordinary space entitlement. UOA remains the authority for both.
  const buildViewer = async (actorContext: AuthorizedActionContext): Promise<SpaceViewer> => {
    enterKnowledgeInferenceActorContext(actorContext)
    const { actorType, actorId } = actorContext.actor
    const principal: SpaceViewerPrincipal =
      actorType === 'user' || actorType === 'agent'
        ? { actorType, actorId }
        : { actorType: 'service', actorId }
    // The selected team bounds every space this viewer reads or writes.
    const teamId = actorContext.tenant.teamId ?? null
    if (actorType === 'service') {
      return loadSpaceViewer(prisma, actorContext.tenant.organizationId, principal, { teamId })
    }
    const userId = actorContext.actionContext.effectiveUserId
      ?? (actorType === 'user' ? actorId : null)
    const liveEntitlements = userId
      ? await resolveLive(prisma, {
          organizationId: actorContext.tenant.organizationId,
          userId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          uoaReadScope: requestUoaReadOf(actorContext),
        }, deps.uoaReadDeps)
      : undefined
    const disclosureViewer = await resolveViewer(
      prisma,
      actorContext.tenant.organizationId,
      userId,
      {
        sourceActor: actorContext,
        ...(actorType === 'agent' ? { agentId: actorId } : {}),
        ...(liveEntitlements ? { liveEntitlements } : {
          uoaIdentity: actorContext.actionContext.uoaIdentity,
        }),
        teamId,
      },
    )
    const viewer = await loadSpaceViewer(
      prisma,
      actorContext.tenant.organizationId,
      principal,
      liveEntitlements ? { liveEntitlements, effectiveUserId: userId, teamId } : { teamId },
    )
    return { ...viewer, disclosureViewer }
  }

  const denyAccess = (reply: FastifyReply, reason: string) =>
    sendApiError(reply, 403, 'POLICY_DENIED', `Knowledge base access denied: ${reason}`)

  const disclosureViewerFor = (viewer: SpaceViewer): DisclosureViewer | null =>
    viewer.disclosureViewer ?? null

  const canReadVersionWithViewer = (
    version: Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>,
    disclosureViewer: DisclosureViewer | null,
  ): boolean => disclosureViewer === null || canReadKnowledgePageVersion(version, disclosureViewer)

  const canReadVersion = (
    viewer: SpaceViewer,
    version: Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>,
  ): boolean => canReadVersionWithViewer(version, disclosureViewerFor(viewer))

  const canReadPageVersionsWithViewer = async (
    page: KnowledgePageRecord,
    disclosureViewer: DisclosureViewer | null,
  ): Promise<boolean> => allKnowledgePageVersionsReadable(provider, page, disclosureViewer)

  const canReadPageVersion = async (
    viewer: SpaceViewer,
    page: KnowledgePageRecord,
  ): Promise<boolean> => canReadPageVersionsWithViewer(page, disclosureViewerFor(viewer))

  // Loads a space and enforces read/write access; sends 404/403 and returns null
  // when the caller may not proceed.
  const accessSpace = async (
    actorContext: AuthorizedActionContext,
    spaceId: string,
    viewer: SpaceViewer,
    mode: 'read' | 'write',
    reply: FastifyReply,
  ): Promise<KnowledgeSpaceRecord | null> => {
    const space = await provider.getSpace(actorContext.tenant.organizationId, spaceId)
    // Another team's space answers exactly as a missing one does.
    if (!space || !isSpaceInViewerTeam(space, viewer)) {
      sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
      return null
    }
    if (!(mode === 'read' ? canReadSpace(space, viewer) : canWriteSpace(space, viewer))) {
      denyAccess(reply, mode === 'read' ? 'NOT_A_SPACE_MEMBER' : 'WRITE_NOT_PERMITTED')
      return null
    }
    return space
  }

  // The person-to-person share arm of the two access modes, and the only place
  // a `KnowledgePageShare` ever widens anything. `viewerHoldsPageShare` carries
  // the preconditions; a caller that needs the owner's own authority asks
  // `requirePageOwnerWrite` instead.
  const pageShareAllows = (
    actorContext: AuthorizedActionContext,
    page: KnowledgePageRecord,
    viewer: SpaceViewer,
    mode: 'read' | 'write',
  ): Promise<boolean> => viewerHoldsPageShare(prisma, {
    organizationId: actorContext.tenant.organizationId,
    actorType: actorContext.actor.actorType,
    page,
    viewer,
    minimum: mode === 'read' ? 'view' : 'edit',
  })

  // Enforces access on the space a page belongs to, plus the page-level share
  // arm for a person the owner shared this page (or an ancestor folder) with.
  const accessPageSpace = async (
    actorContext: AuthorizedActionContext,
    page: KnowledgePageRecord,
    viewer: SpaceViewer,
    mode: 'read' | 'write',
    reply: FastifyReply | null,
    publishedProjection = false,
  ): Promise<KnowledgeSpaceRecord | false> => {
    const space = await provider.getSpace(actorContext.tenant.organizationId, page.spaceId)
    if (!space) {
      if (reply) sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
      return false
    }
    // A page of another team answers exactly as a missing page does, before
    // any share is consulted.
    if (!isSpaceInViewerTeam(space, viewer)) {
      if (reply) sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
      return false
    }
    const spaceAllows = mode === 'read' ? canReadSpace(space, viewer) : canWriteSpace(space, viewer)
    if (!spaceAllows && !(await pageShareAllows(actorContext, page, viewer, mode))) {
      if (reply) denyAccess(reply, mode === 'read' ? 'NOT_A_SPACE_MEMBER' : 'WRITE_NOT_PERMITTED')
      return false
    }

    // Unversioned page metadata and annotations inherit every retained
    // version's source boundary. Letting an editor alter such a page without
    // reading its history would create a disclosure bypass. A share never
    // reaches past it: the basis check runs for a grantee exactly as it does
    // for a member, which is why an `edit` grant cannot open a version the
    // recipient could not already have been shown.
    if (await canReadPageVersion(viewer, page)) return space
    if (mode === 'read' && publishedProjection
      && await readableKnowledgePage(provider, page, disclosureViewerFor(viewer))) return space
    if (reply) denyAccess(reply, 'VERSION_SOURCE_RESTRICTED')
    return false
  }

  /**
   * Write access that ignores shares entirely: the acts that stay the owner's
   * however generously they shared a page — publish, move, archive, and the
   * share routes themselves.
   *
   * Publishing is the owner's statement that a version is current; the tree and
   * the audience are the owner's structure. An editor who could publish would
   * replace the owner's published version without an act of theirs, and an
   * editor who could re-share would make the owner's "Has access" list stop
   * being the truth.
   */
  const requirePageOwnerWrite = async (
    actorContext: AuthorizedActionContext,
    page: KnowledgePageRecord,
    viewer: SpaceViewer,
    reply: FastifyReply,
  ): Promise<boolean> => {
    if ((await accessSpace(actorContext, page.spaceId, viewer, 'write', reply)) === null) return false
    if (await canReadPageVersion(viewer, page)) return true
    denyAccess(reply, 'VERSION_SOURCE_RESTRICTED')
    return false
  }

  /**
   * `POST /spaces/:spaceId/pages` for a recipient of an `edit` share: creating
   * inside a shared folder is writing inside the grant's subtree, so it is
   * allowed, while creating at the space root never consults shares at all.
   *
   * The new page is created by the recipient (`createdBy`) in the owner's space
   * with the owner's scope columns, and inherits the folder's share reach
   * through the ancestor walk rather than through a row of its own.
   */
  const accessSpaceForPageCreate = async (
    actorContext: AuthorizedActionContext,
    spaceId: string,
    viewer: SpaceViewer,
    parentPageId: string | null | undefined,
    reply: FastifyReply,
  ): Promise<KnowledgeSpaceRecord | null> => {
    const space = await provider.getSpace(actorContext.tenant.organizationId, spaceId)
    if (!space || !isSpaceInViewerTeam(space, viewer)) {
      sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
      return null
    }
    if (canWriteSpace(space, viewer)) return space
    if (parentPageId) {
      const parent = await provider.getPage(actorContext.tenant.organizationId, parentPageId)
      // The parent must live in the space being written to; otherwise an edit
      // share on a page in one space would authorize a create in another.
      if (
        parent
        && parent.spaceId === spaceId
        && parent.kind === 'folder'
        && (await pageShareAllows(actorContext, parent, viewer, 'write'))
      ) {
        return space
      }
    }
    denyAccess(reply, 'WRITE_NOT_PERMITTED')
    return null
  }

  const filterReadablePages = async (
    viewer: SpaceViewer,
    pages: readonly KnowledgePageRecord[],
    publishedProjection = false,
  ): Promise<KnowledgePageRecord[]> => {
    const disclosureViewer = disclosureViewerFor(viewer)
    const readable = await Promise.all(pages.map(async page => publishedProjection
      ? readableKnowledgePage(provider, page, disclosureViewer)
      : await canReadPageVersionsWithViewer(page, disclosureViewer) ? page : null))
    return readablePageTree(readable.filter((page): page is KnowledgePageRecord => page !== null))
  }

  const projectPageParent = async (page: KnowledgePageRecord, space: KnowledgeSpaceRecord, viewer: SpaceViewer) => {
    if (!page.parentPageId || canReadSpace(space, viewer)) return page
    const paths = await pageAncestorPaths(prisma, { organizationId: page.organizationId, pageIds: [page.id], viewer })
    return { ...page, parentPageId: paths.get(page.id)?.at(-1)?.id ?? null }
  }

  return {
    provider,
    buildViewer,
    denyAccess,
    accessSpace,
    accessSpaceForPageCreate,
    accessPageSpace,
    // Exposed because a surface that has already settled *whether* a caller may
    // proceed sometimes still has to answer *how far*: the spreadsheet
    // bootstrap tells the pane whether to open writable, and a share is the
    // second way that can be true. Never a substitute for `accessPageSpace` —
    // it answers only the share half and enforces nothing.
    pageShareAllows,
    projectPageParent,
    canReadVersion,
    canReadPageVersionsWithViewer,
    requirePageOwnerWrite,
    buildDisclosureViewer: disclosureViewerFor,
    filterReadablePages,
    readablePage: (viewer: SpaceViewer, page: KnowledgePageRecord) =>
      readableKnowledgePage(provider, page, disclosureViewerFor(viewer)),
  }
}

/**
 * Generic Knowledge paths remain the one editor/history surface, but a page
 * mapped as an agent core document takes the agent's live, field-sensitive
 * authority with it. Space write access alone can never rewrite a persona.
 */
export const requireAgentCoreDocumentEditAuthority = async (
  deps: KnowledgeRouteDeps,
  actorContext: AuthorizedActionContext,
  pageId: string,
  reply: FastifyReply,
): Promise<boolean> => {
  const core = await isAgentCoreDocumentPage(deps.prisma, pageId)
  if (!core) return true
  const refusal = await agentCoreDocumentEditRefusal(deps.prisma, actorContext, core)
  if (!refusal) return true
  sendApiError(reply, refusal.status, refusal.code, refusal.error)
  return false
}

export const agentCoreDocumentEditRefusal = async (
  prisma: RouteDeps['prisma'],
  actorContext: AuthorizedActionContext,
  core: NonNullable<Awaited<ReturnType<typeof isAgentCoreDocumentPage>>>,
) => {
  if (actorContext.actor.actorType !== 'user') {
    return { status: 403, code: 'AGENT_CORE_HUMAN_EDIT_REQUIRED', error: 'Only an authorized person may edit active agent instructions' }
  }
  const agent = await prisma.agent.findFirst({
    where: { id: core.agentId, organizationId: actorContext.tenant.organizationId },
    select: {
      id: true,
      organizationId: true,
      ownerUserId: true,
      systemManaged: true,
      todosEnabled: true,
      visibility: true,
    },
  })
  if (!agent) {
    return { status: 404, code: 'AGENT_NOT_FOUND', error: 'Agent not found' }
  }
  try {
    // `assertAgentFieldAuthority` resolves the live entitlement before the
    // provider begins its write transaction. The mutable page writer then uses
    // a revision CAS, preventing a stale editor from racing a newer human edit.
    // The request's own admitted authority, as the agent's other edits use:
    // asked cold, a UOA-bound owner was refused as "access not active".
    await assertAgentFieldAuthority(prisma, {
      sourceActor: actorContext,
      organizationId: actorContext.tenant.organizationId,
      teamId: actorContext.tenant.teamId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      userId: actorContext.actor.actorId,
    }, agent, {})
    return null
  } catch (error) {
    if (error instanceof AgentEditAuthorityError) {
      return { status: 403, code: error.code, error: error.message }
    }
    throw error
  }
}
