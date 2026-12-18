import { isSelectedTeam, knowledgeSpaceInTeamWhere } from '@nessie/db'
import { canReadSpace, canWriteSpace, coreDocumentFilename, ensureMyDocsSpace, isAgentCoreDocumentPage,
  type KnowledgePageTreeNode,
} from '@nessie/knowledge'
import { z } from 'zod'

import { emitAuditEvent } from '../../services/audit.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitMcpDocument, documentViewer, NOT_AVAILABLE, openMcpEditableDocument, PAGE_UNREACHABLE,
} from './document-access.js'
import { DOCUMENT_CURSOR_INVALID, hasDocumentCursorAuthority, openDocListCursor, sealDocListCursor,
} from './document-cursor.js'
import { readDocumentVersion } from './document-search.js'
import { spaceCreateTool } from './document-spaces.js'
import { readDocumentTickets } from './document-tickets.js'

export { NOT_AVAILABLE, PAGE_UNREACHABLE }

/** Pages per `nessie_doc_list` call: the default, and the most a call returns. */
export const DOC_LIST_DEFAULT_LIMIT = 100
export const DOC_LIST_MAX_LIMIT = 200

/**
 * Documents â€” the knowledge base.
 *
 * Every call goes through the same provider and the same `canReadSpace` /
 * `canWriteSpace` predicates the HTTP routes use, and every mutation is checked
 * against the same policy engine first. That matters more here than anywhere
 * else in this tool set: what a person may read or write is decided by space
 * visibility, project membership, personal spaces, agent-owned notebooks and
 * the write-restricted switch together, and re-deriving any of it in a tool
 * would be a second, weaker answer to a question the platform already answers.
 *
 * The routes' own `accessSpace` helper cannot be called from here because it
 * writes its refusal into a Fastify reply, which a tool does not have. The
 * predicates underneath it are what actually decide, and those are what these
 * call.
 *
 * Publishing is a request rather than a write, and lives beside these in
 * `document-publish.ts`.
 */

/**
 * One answer for "no such space" and "not yours".
 *
 * Which it was is not something an agent should be able to learn by walking
 * ids, and the distinction would be the only interesting thing in the reply.
 */
const SPACE_UNREACHABLE = {
  error: 'Space not found, or not one this account can use.',
} as const

/**
 * One row of a space listing: what an agent needs to choose a page and the ids
 * it passes on. No body, no version, no null field; the page itself is
 * `nessie_doc_get`.
 */
const pageSummary = (page: KnowledgePageTreeNode) => ({
  id: page.id,
  title: page.title,
  kind: page.kind,
  ...(page.parentPageId ? { parentPageId: page.parentPageId } : {}),
  ...(page.childPageIds.length ? { childPageIds: page.childPageIds } : {}),
  updatedAt: page.updatedAt,
})

/**
 * Record that a write arrived through an agent credential.
 *
 * The actor is the granting human either way â€” that is what the credential
 * means â€” so without this the audit log could not tell a person's own edit from
 * one their agent made on their behalf. `via` is the difference.
 */
const auditDocumentWrite = async (
  context: McpToolContext,
  input: {
    action: 'kb.page.created' | 'kb.page.updated'
    metadata: Record<string, unknown>
    resourceId: string
  },
): Promise<void> => {
  await emitAuditEvent(context.prisma, {
    action: input.action,
    actorContext: context.actorContext,
    metadata: { ...input.metadata, via: 'mcp_agent_credential' },
    outcome: 'success',
    resourceId: input.resourceId,
    resourceType: 'knowledge_page',
  })
}

/**
 * The person's own My Docs, created if they have never opened Documents.
 *
 * Spaces are provisioned lazily â€” My Docs when a person first opens Documents â€”
 * so an agent working for somebody who never has found no space to write in,
 * and "draft me a document" had no answer. An omitted destination means My
 * Docs, as it does for the Personal Assistant, created by the one function the
 * admin's My Docs route calls, under the same policy and in the team the
 * credential was approved in.
 */
const myDocsSpaceId = async (context: McpToolContext): Promise<string | { error: string }> => {
  const { organizationId, projectId, teamId } = context.actorContext.tenant
  if (!isSelectedTeam(teamId)) {
    return { error: 'My Docs belong to a team; name a spaceId from nessie_space_list instead.' }
  }
  const userId = context.actorContext.actor.actorId
  const existing = await context.prisma.knowledgeSpace.findFirst({
    where: { organizationId, userId, visibility: 'private', deletedAt: null,
      metadata: { path: ['personal'], equals: true }, ...knowledgeSpaceInTeamWhere(teamId, userId) },
    select: { id: true },
  })
  if (existing) return existing.id
  if (!projectId) return { error: 'Name a writable spaceId from nessie_space_list instead.' }

  const decision = await context.checkPolicy(
    context.prisma,
    context.actorContext,
    'knowledge_space',
    'create',
  )
  if (!decision.allowed) return { error: `Knowledge base access denied: ${decision.reasonCode}` }
  const { created, spaceId } = await ensureMyDocsSpace(context.prisma, {
    organizationId,
    projectId,
    teamId,
    userId: context.actorContext.actor.actorId,
  })
  if (created) {
    await emitAuditEvent(context.prisma, {
      action: 'kb.space.created',
      actorContext: context.actorContext,
      metadata: { name: 'My Docs', personal: true, via: 'mcp_agent_credential' },
      outcome: 'success',
      resourceId: spaceId,
      resourceType: 'knowledge_space',
    })
  }
  return spaceId
}

export const documentTools = (): McpToolDefinition[] => [
  {
    description:
      'List the knowledge spaces this account can read. Spaces are the '
      + 'top-level containers documents live in. Set includePersonal to include '
      + 'this person\'s own My Docs.',
    inputSchema: {
      includePersonal: z.boolean().optional(),
      projectId: z.string().uuid().optional(),
    },
    effect: 'read',
    title: 'List document spaces',
    name: 'nessie_space_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_read')
      const access = context.knowledge
      if (!access) return NOT_AVAILABLE

      const viewer = await access.buildViewer(context.actorContext)
      // Org-wide unless the caller narrows it. The session's own project claim
      // is an accident of how the account was created, and narrowing by it hid
      // spaces callers were entitled to read â€” see the note on the route.
      const result = await access.provider.listSpaces({
        includePersonal: input.includePersonal === true,
        limit: 50,
        organizationId: context.actorContext.tenant.organizationId,
        ...(typeof input.projectId === 'string' ? { projectId: input.projectId } : {}),
        viewer,
      })
      return { spaces: result.data }
    },
  },
  spaceCreateTool,
  {
    description: 'List the documents and folders of one space as short summaries, in the order the Documents screen’s '
      + 'own listing uses. Each has id, title, kind and updatedAt, its parentPageId unless it is at the root of the '
      + 'space, and childPageIds unless it has none. The list carries no body and no version: read one with '
      + 'nessie_doc_get. To find a document by what it says, use nessie_doc_search. It returns up to limit pages. '
      + 'When nextCursor is not null the list is partial: pass it back as cursor with the same spaceId and limit '
      + 'for the next page. A cursor works only for this connection, for ten minutes.',
    inputSchema: {
      spaceId: z.string().uuid(),
      cursor: z.string().min(1).max(4000).optional().describe('nextCursor from the previous call, with the same spaceId and limit.'),
      limit: z.number().int().min(1).max(DOC_LIST_MAX_LIMIT).optional()
        .describe(`Pages per call; ${DOC_LIST_DEFAULT_LIMIT} by default, at most ${DOC_LIST_MAX_LIMIT}.`),
    },
    effect: 'read',
    title: 'List documents',
    name: 'nessie_doc_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_read')
      const access = context.knowledge
      if (!access) return NOT_AVAILABLE
      if (!hasDocumentCursorAuthority(context)) return { error: 'Document listing is unavailable on this connection.' }

      // The page-summaries route's admission, in its order.
      const organizationId = context.actorContext.tenant.organizationId
      const decision = await context.checkPolicy(context.prisma, context.actorContext, 'knowledge_page', 'view')
      if (!decision.allowed) return { error: `Knowledge base access denied: ${decision.reasonCode}` }
      const spaceId = input.spaceId as string
      const limit = (input.limit as number | undefined) ?? DOC_LIST_DEFAULT_LIMIT
      const space = await access.provider.getSpace(organizationId, spaceId)
      const { viewer, error } = await documentViewer(context, access)
      if (!viewer) return { error }
      if (!space || !canReadSpace(space, viewer)) return SPACE_UNREACHABLE
      const cursor = typeof input.cursor === 'string'
        ? openDocListCursor(context, spaceId, limit, input.cursor) : undefined
      if (cursor === null) return DOCUMENT_CURSOR_INVALID

      // The route's own rows. Every page this viewer cannot read is gone before
      // the list is cut into pages, so no page, cursor or gap shows one exists.
      const all = await access.provider.listPageSummaries({
        disclosureViewer: access.buildDisclosureViewer(viewer) ?? undefined,
        organizationId,
        spaceId,
        includeRowFacts: false,
      })
      const after = cursor ? all.findIndex((page) => page.id === cursor.lastPageId) : -1
      if (cursor && after === -1) return DOCUMENT_CURSOR_INVALID
      const pages = all.slice(after + 1, after + 1 + limit).map(pageSummary)
      const last = pages.at(-1)
      return {
        pages,
        nextCursor: last && after + 1 + pages.length < all.length
          ? sealDocListCursor(context, spaceId, limit, last.id)
          : null,
      }
    },
  },
  {
    description: 'Read one document by id, including its body, status, editing tools for its format and the linked '
      + 'tickets this account may read (or why tickets were not read). '
      + 'Uploaded files retain original bytes; use the advertised source tools instead of editing extracted text. '
      + 'A document this account may read only as published comes back with publishedReadOnly true: its published '
      + 'text, no editing tools and no history. '
      + 'agentInstructions marks an agent\'s AGENTS.md or personality.md, which keeps its filename. '
      + 'Pass a versionId from nessie_doc_versions to read that earlier version\'s body instead.',
    inputSchema: {
      pageId: z.string().uuid(),
      versionId: z.string().uuid().optional().describe('A version id from nessie_doc_versions.'),
    },
    effect: 'read',
    requiredScope: 'documents_read',
    title: 'Read a document',
    name: 'nessie_doc_get',
    run: async (context, input) => {
      if (typeof input.versionId === 'string') {
        return readDocumentVersion(context, input.pageId as string, input.versionId)
      }
      requireScope(context.scopes, 'documents_read')
      const admitted = await admitMcpDocument(context, input.pageId as string, 'read', true)
      if ('error' in admitted) return admitted
      const { actor, page, viewer } = admitted
      const editingTools = page.publishedReadOnly ? [] : page.kind === 'file'
        ? ['nessie_doc_source_read', 'nessie_doc_source_update'] : page.kind === 'package'
          ? ['nessie_doc_package_read', 'nessie_doc_package_edit'] : page.kind === 'spreadsheet'
            ? ['nessie_sheet_describe', 'nessie_sheet_read_range', 'nessie_sheet_write_range'] : page.kind === 'document'
              ? ['nessie_doc_update'] : []
      const [core, tickets] = await Promise.all([
        isAgentCoreDocumentPage(context.prisma, page.id),
        readDocumentTickets(context, { actor, viewer }, page.id),
      ])
      return { page, editingTools, ...tickets, ...(page.kind === 'file' && !page.publishedReadOnly
        ? { attachmentId: page.latestVersion?.attachmentId ?? null } : {}),
      ...(core ? { agentInstructions: { agentId: core.agentId, role: core.role,
        filename: coreDocumentFilename(core.role) } } : {}) }
    },
  },
  {
    description:
      'Create a document in a space. It is created as a draft: publishing is a '
      + 'human act, which nessie_doc_publish asks for. Omit spaceId to create it '
      + 'in this person\'s own My Docs, which is made if it does not exist yet. '
      + '`body` is Markdown.',
    inputSchema: {
      body: z.string().optional(),
      spaceId: z.string().uuid().optional(),
      summary: z.string().optional(),
      title: z.string().min(1),
    },
    effect: 'write',
    title: 'Create a document',
    name: 'nessie_doc_create',
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_write')
      const access = context.knowledge
      if (!access) return NOT_AVAILABLE

      const decision = await context.checkPolicy(
        context.prisma,
        context.actorContext,
        'knowledge_page',
        'create',
      )
      if (!decision.allowed) {
        return { error: `Knowledge base access denied: ${decision.reasonCode}` }
      }

      const organizationId = context.actorContext.tenant.organizationId
      const destination = typeof input.spaceId === 'string'
        ? input.spaceId
        : await myDocsSpaceId(context)
      if (typeof destination !== 'string') return destination
      const spaceId = destination
      const space = await access.provider.getSpace(organizationId, spaceId)
      const viewer = await access.buildViewer(context.actorContext)
      if (!space || !canWriteSpace(space, viewer)) return SPACE_UNREACHABLE

      const page = await access.provider.createPage({
        authorId: context.actorContext.actor.actorId,
        authorType: 'user',
        // A page inherits its project from the destination space; accepting one
        // from the caller would let a document claim a project its space is
        // not in.
        createdBy: context.actorContext.actor.actorId,
        organizationId,
        projectId: space.projectId,
        spaceId,
        title: input.title as string,
        ...(typeof input.body === 'string' ? { body: input.body } : {}),
        ...(typeof input.summary === 'string' ? { summary: input.summary } : {}),
      })

      await auditDocumentWrite(context, {
        action: 'kb.page.created',
        metadata: { spaceId, title: page.title },
        resourceId: page.id,
      })
      return { page }
    },
  },
  {
    description:
      'Update a document. For an existing draft body, pass expectedRevision from the document you read. The published version is unchanged '
      + 'until a person publishes it.',
    inputSchema: {
      body: z.string().optional(),
      /**
       * The revision the agent read. Supplying it makes the write refuse rather
       * than silently overwrite a change made since.
       */
      expectedRevision: z.number().int().optional(),
      pageId: z.string().uuid(),
      summary: z.string().optional(),
      title: z.string().min(1).optional(),
    },
    effect: 'write',
    title: 'Update a document',
    name: 'nessie_doc_update',
    run: async (context, input) => {
      const admitted = await openMcpEditableDocument(context, input.pageId as string)
      if ('error' in admitted) return admitted
      const access = context.knowledge!
      const existing = admitted.page
      const organizationId = context.actorContext.tenant.organizationId
      if (typeof input.body === 'string' && existing.kind !== 'document') {
        return { error: 'Use nessie_doc_source_update for uploaded files, nessie_doc_package_edit for wireframes, '
          + 'or nessie_sheet_* for native spreadsheets. This tool edits rich-text document bodies only.' }
      }

      if (typeof input.body === 'string' && existing.latestVersion
        && existing.latestVersion.id !== existing.publishedVersionId && typeof input.expectedRevision !== 'number') {
        return { code: 'KNOWLEDGE_PAGE_REVISION_CONFLICT',
          error: 'Read the active draft and pass its page revision as expectedRevision before replacing its body.' }
      }

      const fields = {
        ...(typeof input.body === 'string' ? { body: input.body } : {}),
        ...(typeof input.summary === 'string' ? { summary: input.summary } : {}),
        ...(typeof input.title === 'string' ? { title: input.title } : {}),
      }
      if (Object.keys(fields).length === 0) {
        return { error: 'No updatable fields were provided.' }
      }
      // The same rules as the page PATCH: the agent page's edit authority, and the fixed filename.
      const { core } = admitted
      if (core) {
        if (typeof input.title === 'string' && input.title !== coreDocumentFilename(core.role)) {
          return { code: 'AGENT_CORE_FILENAME_REQUIRED',
            error: `Required agent instructions must keep the filename ${coreDocumentFilename(core.role)}` }
        }
      }

      try {
        const page = await access.provider.updatePage(input.pageId as string, {
          ...fields,
          authorId: context.actorContext.actor.actorId,
          authorType: 'user',
          organizationId,
          expectedRevision: typeof input.expectedRevision === 'number' ? input.expectedRevision : existing.revision,
        })
        if (!page) return PAGE_UNREACHABLE

        await auditDocumentWrite(context, {
          action: 'kb.page.updated',
          metadata: { spaceId: existing.spaceId },
          resourceId: page.id,
        })
        return { page }
      } catch (error) {
        // A stale write is a real answer, not a fault: the agent should re-read
        // and decide, exactly as the editor offers a person the choice.
        if (error instanceof Error && error.name === 'KnowledgePageRevisionConflictError') {
          return {
            error:
              'This document changed since you read it. Read it again and re-apply '
              + 'your edit.',
            retryable: true,
          }
        }
        throw error
      }
    },
  },
]
