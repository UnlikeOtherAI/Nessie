import type { FastifyReply, FastifyRequest } from 'fastify'
import {
  buildNativeSourceRef, buildSpaceSourceRef, canReadSpace, canWriteSpace, isAgentCoreDocumentPage, isSpaceInViewerTeam,
  type KnowledgePageRecord, type KnowledgeSpaceRecord, type SpaceViewer,
} from '@nessie/knowledge'
import { isAdminRole, KnowledgeSpaceResponseSchema } from '@nessie/schemas'
import type {
  AuthorizedActionContext,
  KnowledgeSpaceResponse,
  PaginationMeta,
  PolicyAction,
  PolicyDecision,
  PolicyResourceType,
} from '@nessie/schemas'
import { sendApiError } from '../lib/api.js'
import { agentCoreDocumentEditRefusal } from '../services/knowledge-document-policy.js'
import { createKnowledgeReader, type KnowledgeReaderDeps } from '../services/knowledge-reader.js'
import { checkPolicy } from '../services/policy.js'
import type { RouteDeps } from './types.js'
import { projectResearchReader, type ResearchReaderProjection } from './knowledge-research-projection.js'

// Shared knowledge-base access/envelope helpers used by both the page routes
// (knowledge-base.ts) and the annotation routes (knowledge-comments.ts), so the
// two-layer access model (coarse policy gate + per-space canRead/canWrite) and
// the response envelope stay identical across them.
export type KnowledgeRouteDeps = RouteDeps & KnowledgeReaderDeps & {
  waitForPresenceReplies?: (windowMs: number) => Promise<void>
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

export const attachSpaceEnvelope = (
  space: KnowledgeSpaceRecord,
  decision: PolicyDecision,
  viewer: SpaceViewer,
  actorContext: AuthorizedActionContext,
): KnowledgeSpaceResponse => KnowledgeSpaceResponseSchema.parse({
  ...space,
  ownerAgentId: space.ownerAgentId ?? null,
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
  const reader = createKnowledgeReader(deps)
  const { provider, pageShareAllows, canReadPageVersion } = reader

  const denyAccess = (reply: FastifyReply, reason: string) =>
    sendApiError(reply, 403, 'POLICY_DENIED', `Knowledge base access denied: ${reason}`)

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

  const accessPageSpace = async (
    actorContext: AuthorizedActionContext,
    page: KnowledgePageRecord,
    viewer: SpaceViewer,
    mode: 'read' | 'write',
    reply: FastifyReply | null,
    publishedProjection = false,
  ): Promise<KnowledgeSpaceRecord | false> => {
    const result = await reader.resolvePageSpace(actorContext, page, viewer, mode, publishedProjection)
    if ('space' in result) return result.space
    if (reply) {
      if (result.denied === 'KNOWLEDGE_SPACE_NOT_FOUND') sendApiError(reply, 404, result.denied, 'Space not found')
      else if (result.denied === 'KNOWLEDGE_PAGE_NOT_FOUND') sendApiError(reply, 404, result.denied, 'Page not found')
      else denyAccess(reply, result.denied)
    }
    return false
  }

  /** What `POST /pages/:pageId/reindex` admits: the page edit policy and write access to this page. */
  const canRetryPageIndexing = async (
    actorContext: AuthorizedActionContext,
    page: KnowledgePageRecord,
    viewer: SpaceViewer,
  ): Promise<boolean> => {
    const decision = await checkPolicy(deps.prisma, actorContext, 'knowledge_page', 'edit')
    return decision.allowed && await accessPageSpace(actorContext, page, viewer, 'write', null) !== false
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
  ): Promise<KnowledgeSpaceRecord | false> => {
    const space = await accessSpace(actorContext, page.spaceId, viewer, 'write', reply)
    if (!space) return false
    if (await canReadPageVersion(viewer, page)) return space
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

  return {
    ...reader, denyAccess, accessSpace, accessSpaceForPageCreate, accessPageSpace, requirePageOwnerWrite,
    canRetryPageIndexing,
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
