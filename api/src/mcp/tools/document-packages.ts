import { editDocumentPackage } from '@nessie/knowledge'
import { PackageDeltaSchema, parseDocumentPackage } from '@nessie/schemas'
import { z } from 'zod'
import { emitAuditEvent } from '../../services/audit.js'
import { withKnowledgeInferenceActorContext } from '../../services/knowledge-inference-origin.js'
import type { McpToolDefinition } from '../tool-context.js'
import { openMcpDocument } from './document-access.js'

export const documentPackageTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_doc_package_read', title: 'Read a wireframe package', effect: 'read',
    description: 'Read a wireframe document’s file list and revision, or one exact package file with bounded '
      + 'continuation. Use nessie_doc_package_edit to apply atomic changes to that revision.',
    inputSchema: { pageId: z.string().uuid(), path: z.string().max(240).optional(),
      revision: z.number().int().nonnegative().optional(), offset: z.number().int().nonnegative().optional() },
    run: async (context, input) => {
      const admitted = await openMcpDocument(context, input.pageId as string, 'read')
      if ('error' in admitted) return admitted
      const { page } = admitted
      if (page.kind !== 'package' || !page.latestVersion?.body) return { error: 'This document is not a wireframe package.' }
      if (input.revision !== undefined && input.revision !== page.revision) {
        return { error: 'The package changed. Read its file list again.', retryable: true }
      }
      const content = parseDocumentPackage(page.latestVersion.body)
      if (input.path === undefined) return {
        revision: page.revision, files: Object.keys(content.files), settings: content.settings,
      }
      if (!Object.hasOwn(content.files, input.path as string)) return { error: 'Package file not found.' }
      const source = content.files[input.path as string]!
      const offset = Number(input.offset ?? 0)
      if (offset && input.revision === undefined) return { error: 'Continuation requires the revision from the first read.' }
      return { revision: page.revision, path: input.path, content: source.slice(offset, offset + 12000),
        nextOffset: offset + 12000 < source.length ? offset + 12000 : null }
    },
  },
  {
    name: 'nessie_doc_package_edit', title: 'Edit a wireframe package', effect: 'write',
    description: 'Apply atomic wireframe file edits to a read revision. Each find must match exactly once. '
      + 'All operations save together or none do. A conflict requires a fresh read and adapted edits.',
    inputSchema: { pageId: z.string().uuid(), ...PackageDeltaSchema.shape },
    run: async (context, input) => {
      const admitted = await openMcpDocument(context, input.pageId as string, 'write')
      if ('error' in admitted) return admitted
      const parsed = PackageDeltaSchema.safeParse({ revision: input.revision, operations: input.operations })
      if (!parsed.success) return { error: 'Invalid package edit.' }
      try {
        const page = await withKnowledgeInferenceActorContext(context.actorContext, () =>
          editDocumentPackage(context.knowledge!.provider, admitted.page, {
            delta: parsed.data, authorId: context.actorContext.actor.actorId, authorType: 'user',
          }))
        await emitAuditEvent(context.prisma, { action: 'kb.page.updated', actorContext: context.actorContext,
          metadata: { via: 'mcp_agent_credential', revision: page.revision }, outcome: 'success',
          resourceId: page.id, resourceType: 'knowledge_page' })
        return { page: { id: page.id, revision: page.revision, versionId: page.latestVersion?.id }, persisted: true }
      } catch (error) {
        if (error instanceof Error && error.name === 'KnowledgePageRevisionConflictError') {
          return { error: 'The package changed. Read it again and adapt the edit.', retryable: true }
        }
        throw error
      }
    },
  },
]
