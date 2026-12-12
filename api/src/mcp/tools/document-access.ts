import { canReadSpace, canWriteSpace, viewerHoldsPageShare, isAgentCoreDocumentPage, type KnowledgePageRecord,
  type KnowledgeSpaceRecord, type SpaceViewer } from '@nessie/knowledge'
import { captureSavedActorAuthority, consumeActorHumanAuthority, liveEntitlementsMatchReader,
  prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { KnowledgeAccess } from '../../services/knowledge-reader.js'
import type { McpToolContext } from '../tool-context.js'
import { AGENT_CORE_HUMAN_EDIT_REQUIRED, agentCoreDocumentEditRefusal } from '../../services/knowledge-document-policy.js'
import { requireScope } from '../scopes.js'
import { admitMcpAgentActor } from './agents.js'

export const NOT_AVAILABLE = {
  error: 'The knowledge base is not available on this deployment.',
} as const

export const PAGE_UNREACHABLE = {
  error: 'Document not found, or not one this account can use.',
} as const

/** The MCP actor is reconstructed for the selected team, so its proof must be prepared there. */
export const documentViewer = async (context: McpToolContext, access: KnowledgeAccess) => {
  const actor = context.actorContext
  if (!actor.actionContext.uoaIdentity) return { actor, viewer: await access.buildViewer(actor) }
  const prepared = context.humanAuthority && await prepareActorHumanAuthority(context.humanAuthority, actor)
  const current = prepared?.actorContext
  const decision = current ? await consumeActorHumanAuthority(context.prisma, current) : prepared?.decision
  if (current && decision?.status === 'allowed') {
    const live = decision.entitlements
    if (live.kind !== 'uoa' || !liveEntitlementsMatchReader(live, current.tenant.organizationId,
      current.actor.actorId, current.tenant.teamId)) return { error: 'Your access to this team is not active.' }
    const admitted = { ...current, actor: { ...current.actor, roles: [live.organizationRole] },
      actionContext: { ...current.actionContext, uoaTeamRoles: { ...live.teamRoles } } }
    return { actor: admitted, viewer: await access.buildViewer(admitted, live) }
  }
  return { error: decision?.status === 'denied'
    ? 'Your access to this team is not active.' : 'Team access could not be verified. Retry the call.' }
}

/** Document kinds share the same selected-team, source-disclosure and page-share admission. */
export const openMcpDocument = async (
  context: McpToolContext, pageId: string, mode: 'read' | 'write', publishedProjection = false,
): Promise<{ page: KnowledgePageRecord } | { error: string }> => {
  requireScope(context.scopes, mode === 'read' ? 'documents_read' : 'documents_write')
  const admitted = await admitMcpDocument(context, pageId, mode, publishedProjection)
  return 'error' in admitted ? admitted : { page: admitted.page }
}

/**
 * The page read, as `GET /api/knowledge-base/pages/:pageId` makes it, and the
 * one document read that serves a reader of the published version only. The
 * route asks its space admission for the published projection and then reads
 * the page through `readablePage`; this is that reader. What comes back is
 * marked `publishedReadOnly`: the published words, and no newer title, parent,
 * label or history. The history, source and package reads and every write keep
 * the whole-history admission, as their routes do.
 */
export const openMcpPage = (context: McpToolContext, pageId: string) =>
  openMcpDocument(context, pageId, 'read', true)

/** Resolve the persisted document role before choosing a write scope. */
export const openMcpEditableDocument = async (context: McpToolContext, pageId: string) => {
  if (!context.scopes.includes('agents_write')) requireScope(context.scopes, 'documents_write')
  const core = await isAgentCoreDocumentPage(context.prisma, pageId)
  if (!core) {
    const admitted = await openMcpDocument(context, pageId, 'write')
    return 'error' in admitted ? admitted : { ...admitted, core }
  }
  requireScope(context.scopes, 'agents_write')
  const editor = await admitCoreDocumentEditor(context, core)
  if ('code' in editor) return editor
  // Preserve page disclosure and selected-team checks. The agent field
  // authority above supplies the edit permission for this bound page.
  const admitted = await admitMcpDocument(context, pageId, 'read')
  if ('error' in admitted) return admitted
  if (admitted.page.publishedReadOnly) return PAGE_UNREACHABLE
  return { ...admitted, core }
}

/**
 * The document authorization after the calling tool checks its scope. A page
 * whose whole history this viewer may read is admitted as it is. With
 * `publishedProjection`, a reader of the published version only is admitted to
 * that projection, as the page route admits them; without it they are refused,
 * as the history, file, package and write routes refuse them.
 */
export const admitMcpDocument = async (
  context: McpToolContext, pageId: string, mode: 'read' | 'write', publishedProjection = false,
): Promise<{
  actor: AuthorizedActionContext
  page: KnowledgePageRecord
  space: KnowledgeSpaceRecord
  viewer: SpaceViewer
} | { error: string }> => {
  const decision = await context.checkPolicy(context.prisma, context.actorContext, 'knowledge_page',
    mode === 'read' ? 'read' : 'edit')
  if (!decision.allowed) return { error: `Knowledge base access denied: ${decision.reasonCode}` }
  const access = context.knowledge
  if (!access) return NOT_AVAILABLE
  const organizationId = context.actorContext.tenant.organizationId
  const { actor, viewer, error } = await documentViewer(context, access)
  if (!viewer || !actor) return { error: error ?? 'Team access could not be verified. Retry the call.' }
  const page = await access.provider.getPage(organizationId, pageId)
  if (!page) return PAGE_UNREACHABLE
  const space = await access.provider.getSpace(organizationId, page.spaceId)
  if (!space) return PAGE_UNREACHABLE
  const allowed = mode === 'read' ? canReadSpace(space, viewer) : canWriteSpace(space, viewer)
  if (!allowed && !await viewerHoldsPageShare(context.prisma, {
    organizationId, actorType: context.actorContext.actor.actorType, page, viewer,
    minimum: mode === 'read' ? 'view' : 'edit',
  })) return PAGE_UNREACHABLE
  const readable = (await access.filterReadablePages(viewer, [page], publishedProjection))[0]
  if (!readable || mode === 'write' && readable.publishedReadOnly) return PAGE_UNREACHABLE
  return { actor, page: readable, space, viewer }
}

/**
 * An agent's AGENTS.md or personality.md takes the agent page's edit authority, never the notebook's write access
 * alone: the page PATCH's own check, asked as the person with this call's proof of their place in the team.
 */
export const admitCoreDocumentEditor = async (
  context: McpToolContext, core: NonNullable<Awaited<ReturnType<typeof isAgentCoreDocumentPage>>>,
): ReturnType<typeof admitMcpAgentActor> => {
  if (context.actorContext.actor.actorType !== 'user') return AGENT_CORE_HUMAN_EDIT_REQUIRED
  const admitted = await admitMcpAgentActor(context)
  if ('code' in admitted) return admitted
  const { actor } = admitted
  if (!actor.actionContext.uoaIdentity) {
    const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
    const standing = teamId && await captureSavedActorAuthority(context.prisma, {
      organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
    }, actor)
    if (!standing || standing.decision.status !== 'allowed' || standing.decision.entitlements.kind !== 'local') {
      return { code: 'NOT_A_MEMBER', error: 'Your access to this team is not active.' }
    }
  }
  const refusal = await agentCoreDocumentEditRefusal(context.prisma, actor, core)
  return refusal ? { code: refusal.code, error: refusal.error } : admitted
}
