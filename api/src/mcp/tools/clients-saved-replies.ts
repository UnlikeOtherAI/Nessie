import {
  canReadSpace, canWriteSpace, coreDocumentFilename, isAgentCoreDocumentPage,
  KnowledgePageRevisionConflictError, supportsKnowledgeCreationReceipts,
  type KnowledgePageRecord,
} from '@nessie/knowledge'
import { SAVED_REPLY_LABEL, SavedReplyImportBodySchema } from '@nessie/schemas'
import { z } from 'zod'
import {
  CreateKnowledgePageBodySchema, KnowledgePageCreationKeySchema,
  SearchKnowledgePagesBodySchema, UpdateKnowledgePageBodySchema,
} from '../../contracts/knowledge-base.js'
import { agentCoreDocumentEditRefusal } from '../../services/knowledge-document-policy.js'
import { emitAuditEvent } from '../../services/audit.js'
import { importSavedReplyDrafts, SavedReplyImportError } from '../../services/comms/saved-reply-import.js'
import { searchKnowledgePagesByKeyword } from '../../services/knowledge-keyword-search.js'
import { createKnowledgePageWithReceipt } from '../../services/knowledge-page-creations.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitMcpDocument, documentViewer } from './document-access.js'
import { requestMcpDocumentPublication } from './document-publish.js'

const listInput = SearchKnowledgePagesBodySchema.pick({ cursor: true, query: true }).extend({
  spaceId: z.string().uuid(),
}).strict()
const createInput = CreateKnowledgePageBodySchema.pick({ title: true, summary: true }).extend({
  body: z.string().trim().min(1),
  spaceId: z.string().uuid(),
  creationKey: KnowledgePageCreationKeySchema.optional(),
}).strict()
const updateInput = UpdateKnowledgePageBodySchema.pick({ title: true, body: true, summary: true }).extend({
  pageId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative(),
}).strict()

const unavailable = { code: 'KNOWLEDGE_UNAVAILABLE', error: 'Knowledge is unavailable.' }
const spaceNotFound = { code: 'KNOWLEDGE_SPACE_NOT_FOUND', error: 'A reachable team Knowledge space is required.' }
const replyNotFound = { code: 'SAVED_REPLY_NOT_FOUND', error: 'Saved reply not found.' }
const isSavedReply = (page: KnowledgePageRecord) =>
  page.kind === 'document' && page.status !== 'archived' && page.labels.includes(SAVED_REPLY_LABEL)
const pageUrl = (context: McpToolContext, page: KnowledgePageRecord) =>
  `${context.adminOrigin ?? ''}/knowledge-base/spaces/${page.spaceId}?pageId=${page.id}`

const teamSpace = async (context: McpToolContext, spaceId: string, mode: 'read' | 'write') => {
  const { actorContext: actor, knowledge } = context
  if (!knowledge || !actor.tenant.teamId) return null
  const admitted = await documentViewer(context, knowledge)
  if (!admitted.viewer) return null
  const { viewer, actor: person } = admitted
  const space = await knowledge.provider.getSpace(actor.tenant.organizationId, spaceId)
  if (!space || space.teamId !== actor.tenant.teamId) return null
  const canUse = mode === 'read' ? canReadSpace : canWriteSpace
  return canUse(space, viewer) ? { space, viewer, actor: person } : null
}

const policyDenied = (reasonCode: string) => ({
  code: 'POLICY_DENIED', error: `Knowledge base access denied: ${reasonCode}`,
})

const createSavedReply = async (context: McpToolContext, input: z.infer<typeof createInput>) => {
  const { knowledge, prisma } = context
  if (!knowledge) return unavailable
  const { spaceId, creationKey, ...fields } = input
  const destination = await teamSpace(context, spaceId, 'write')
  if (!destination) return spaceNotFound
  const { actor } = destination
  const decision = await context.checkPolicy(prisma, actor, 'knowledge_page', 'create')
  if (!decision.allowed) return policyDenied(decision.reasonCode)
  const { provider } = knowledge
  const body = { ...fields, labels: [SAVED_REPLY_LABEL] }
  const write = {
    ...body, spaceId, projectId: destination.space.projectId, organizationId: actor.tenant.organizationId,
    createdBy: actor.actor.actorId, authorId: actor.actor.actorId, authorType: 'user' as const,
  }
  const audit = (tx: Parameters<typeof emitAuditEvent>[0], page: KnowledgePageRecord) => emitAuditEvent(tx, {
    actorContext: actor, action: 'kb.page.created', resourceType: 'knowledge_page', resourceId: page.id,
    outcome: 'success', metadata: { spaceId, title: page.title },
  })

  let page: KnowledgePageRecord | null
  let revision: number
  let versionId: string | null
  if (creationKey) {
    if (!supportsKnowledgeCreationReceipts(provider)) {
      return { code: 'KNOWLEDGE_CREATION_UNSUPPORTED', error: 'This provider cannot retain creation receipts.' }
    }
    const result = await createKnowledgePageWithReceipt(prisma, provider, actor, creationKey, body, write, audit)
    if (result.kind === 'conflict') {
      return { code: 'KNOWLEDGE_CREATION_CONFLICT', error: 'This creation key belongs to a different draft.' }
    }
    page = result.page
    revision = result.receipt.createdRevision
    versionId = result.receipt.createdVersionId
    if (page?.spaceId !== spaceId || !isSavedReply(page)) return replyNotFound
    page = (await knowledge.filterReadablePages(destination.viewer, [page]))[0] ?? null
  } else {
    page = await provider.createPage(write)
    revision = page.revision
    versionId = page.latestVersion?.id ?? null
    await audit(prisma, page)
  }
  if (!page) return replyNotFound
  const href = pageUrl(context, page)
  if (versionId && page.latestVersion?.id === versionId && page.publishedVersionId === versionId
    && page.status === 'published' && page.revision === revision + 1) {
    return { page, pageUrl: href, publication: { status: 'published' } }
  }
  const publication = versionId
    ? await requestMcpDocumentPublication(context, page.id, {
      expectedVersionId: versionId, expectedSpaceId: spaceId, expectedRevision: revision,
    })
    : { error: 'This page has no draft to publish.' }
  return {
    page, pageUrl: href,
    publication: 'error' in publication ? { ...publication, code: 'SAVED_REPLY_PUBLICATION_REFUSED' } : publication,
  }
}

export const clientsSavedReplyTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_saved_reply_spaces_list', title: 'Find saved reply spaces', effect: 'read',
    description: 'List readable Knowledge spaces in the selected team and show where you can draft saved replies. '
      + 'Pass nextCursor as cursor to continue.',
    inputSchema: SearchKnowledgePagesBodySchema.pick({ cursor: true }).shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { knowledge, prisma } = context
      if (!knowledge) return unavailable
      const teamId = context.actorContext.tenant.teamId
      if (!teamId) return spaceNotFound
      const admitted = await documentViewer(context, knowledge)
      if (!admitted.viewer) return { code: 'KNOWLEDGE_ACCESS_UNAVAILABLE', error: admitted.error }
      const { actor, viewer } = admitted
      const read = await context.checkPolicy(prisma, actor, 'knowledge_page', 'search')
      if (!read.allowed) return policyDenied(read.reasonCode)
      const write = context.scopes.includes('clients_write')
        && (await context.checkPolicy(prisma, actor, 'knowledge_page', 'create')).allowed
      const { cursor } = SearchKnowledgePagesBodySchema.pick({ cursor: true }).parse(input)
      const result = await knowledge.provider.listSpaces({
        organizationId: actor.tenant.organizationId, teamId, viewer, cursor, limit: 50, includePersonal: true,
      })
      return {
        spaces: result.data.filter(space => space.teamId === teamId && canReadSpace(space, viewer))
          .map(space => ({ id: space.id, name: space.name, canWrite: write && canWriteSpace(space, viewer) })),
        nextCursor: result.meta.cursor,
      }
    },
  },
  {
    name: 'nessie_clients_saved_reply_import', title: 'Import saved reply drafts', effect: 'write',
    description: 'Import a saved-reply JSON export into a writable space from nessie_clients_saved_reply_spaces_list. '
      + 'The export contains sourceId, title, body and topic per reply. Review and publish drafts in Knowledge.',
    inputSchema: { spaceId: z.string().uuid(), ...SavedReplyImportBodySchema.shape },
    run: async (context, { spaceId, exportJson }) => {
      requireScope(context.scopes, 'clients_write')
      const { prisma, knowledge, checkPolicy } = context
      if (!knowledge) return unavailable
      const admitted = await documentViewer(context, knowledge)
      if (!admitted.viewer) return { code: 'KNOWLEDGE_ACCESS_UNAVAILABLE', error: admitted.error }
      const { actor, viewer } = admitted
      try {
        return await importSavedReplyDrafts({
          prisma, knowledge: { provider: knowledge.provider, buildViewer: async () => viewer },
          checkPolicy, auditRequest: context.auditRequest,
        }, actor, spaceId as string, exportJson as string)
      } catch (error) {
        if (error instanceof SavedReplyImportError) return { code: error.code, error: error.message }
        throw error
      }
    },
  },
  {
    name: 'nessie_clients_saved_reply_list', title: 'List saved replies', effect: 'read',
    description: 'Search a selected team’s Knowledge space for saved replies. Use a space ID from '
      + 'nessie_clients_saved_reply_spaces_list and pass nextCursor as cursor for the next page.',
    inputSchema: listInput.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { knowledge, prisma } = context
      if (!knowledge) return unavailable
      const { spaceId, cursor, query } = listInput.parse(input)
      const destination = await teamSpace(context, spaceId, 'read')
      if (!destination) return spaceNotFound
      const { actor, viewer } = destination
      const decision = await context.checkPolicy(prisma, actor, 'knowledge_page', 'search')
      if (!decision.allowed) return policyDenied(decision.reasonCode)
      const result = await searchKnowledgePagesByKeyword(knowledge, actor, viewer, {
        spaceId, cursor, query: query?.trim() || undefined, labels: [SAVED_REPLY_LABEL], mode: 'keyword', limit: 50,
      })
      return { hits: result.data.filter(({ page }) => isSavedReply(page)), nextCursor: result.meta.cursor }
    },
  },
  {
    name: 'nessie_clients_saved_reply_create', title: 'Draft a saved reply', effect: 'write',
    description: 'Create a labelled saved reply draft in a writable space from nessie_clients_saved_reply_spaces_list. '
      + 'Write the body in Markdown. '
      + 'Returns the page address and asks the granting person to publish before the reply appears in the composer. '
      + 'Use the same creationKey UUID to retry a submission.',
    inputSchema: createInput.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return createSavedReply(context, createInput.parse(input))
    },
  },
  {
    name: 'nessie_clients_saved_reply_update', title: 'Edit a saved reply draft', effect: 'write',
    description: 'Save a new draft of a saved reply. Get the page ID and revision from nessie_clients_saved_reply_list. '
      + 'Write the body in Markdown and ask the person to publish the new version from the returned page address.',
    inputSchema: updateInput.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { actorContext: actor, knowledge, prisma } = context
      if (!knowledge) return unavailable
      const { pageId, expectedRevision, ...changes } = updateInput.parse(input)
      if (Object.keys(changes).length === 0) return { code: 'VALIDATION_ERROR', error: 'Provide a change to save.' }
      const admitted = await admitMcpDocument(context, pageId, 'write')
      if ('error' in admitted) return { code: 'SAVED_REPLY_NOT_WRITABLE', error: admitted.error }
      const { page: existing, space } = admitted
      if (!actor.tenant.teamId || space.teamId !== actor.tenant.teamId || !isSavedReply(existing)) return replyNotFound
      const core = await isAgentCoreDocumentPage(prisma, pageId)
      if (core) {
        const refusal = await agentCoreDocumentEditRefusal(prisma, actor, core)
        if (refusal) return { code: refusal.code, error: refusal.error }
        if (changes.title !== undefined && changes.title !== coreDocumentFilename(core.role)) {
          return { code: 'AGENT_CORE_FILENAME_REQUIRED', error: `Required agent instructions must keep the filename ${coreDocumentFilename(core.role)}` }
        }
      }
      try {
        const page = await knowledge.provider.updatePage(pageId, {
          ...changes, organizationId: actor.tenant.organizationId, expectedRevision,
          authorId: actor.actor.actorId, authorType: 'user', publishOnSave: false,
        })
        if (!page) return replyNotFound
        if (page.revision !== existing.revision) await emitAuditEvent(prisma, {
          actorContext: actor, action: 'kb.page.updated', resourceType: 'knowledge_page', resourceId: page.id,
          outcome: 'success', metadata: { latestVersionId: page.latestVersion?.id ?? null },
        })
        return { page, pageUrl: pageUrl(context, page) }
      } catch (error) {
        if (error instanceof KnowledgePageRevisionConflictError) return {
          code: 'KNOWLEDGE_PAGE_REVISION_CONFLICT', error: 'This page changed since you started editing.',
          details: { currentRevision: error.currentRevision },
        }
        throw error
      }
    },
  },
]
