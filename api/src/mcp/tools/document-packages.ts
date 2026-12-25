import { editDocumentPackage } from '@nessie/knowledge'
import { DOCUMENT_PACKAGE_LIMITS, PackageDeltaOperationSchema, PackageDeltaSchema, PackagePathSchema,
  parseDocumentPackage } from '@nessie/schemas'
import { z } from 'zod'
import { emitAuditEvent } from '../../services/audit.js'
import { withKnowledgeInferenceActorContext } from '../../services/knowledge-inference-origin.js'
import type { McpToolDefinition } from '../tool-context.js'
import { openMcpDocument } from './document-access.js'

const FILE_READ_CHARS = 12_000
const BATCH_READ_CHARS = 24_000
const readOffset = z.number().int().nonnegative()
const fileRead = z.object({
  path: PackagePathSchema,
  offset: readOffset.optional().describe('Source offset, or the starting offset to search from. Requires revision when nonzero.'),
  maxChars: z.number().int().min(1).max(FILE_READ_CHARS).optional().describe('Maximum source characters for this file.'),
  find: z.string().min(1).max(256).optional().describe('Start near the first exact literal match, such as a table ID.'),
}).strict()

const batchReads = z.array(fileRead).min(1).max(16)
const editFiles = z.object({
  type: z.literal('edit_files'),
  paths: z.array(PackagePathSchema).min(2).max(DOCUMENT_PACKAGE_LIMITS.operations)
    .refine(paths => new Set(paths).size === paths.length, 'Use distinct paths.'),
  find: z.string().min(1).max(DOCUMENT_PACKAGE_LIMITS.fileChars),
  replace: z.string().max(DOCUMENT_PACKAGE_LIMITS.fileChars),
}).strict()
const editOperations = z.array(z.union([PackageDeltaOperationSchema, editFiles]))
  .min(1).max(DOCUMENT_PACKAGE_LIMITS.operations)

const readFiles = (files: Record<string, string>, reads: z.infer<typeof batchReads>) => {
  const perReadBudget = Math.floor(BATCH_READ_CHARS / reads.length)
  return reads.map(({ path, offset: from = 0, maxChars = FILE_READ_CHARS, find }) => {
    if (!Object.hasOwn(files, path)) return { path, error: 'Package file not found.' }
    const source = files[path]!
    const limit = Math.min(maxChars, perReadBudget)
    let offset = from
    if (find !== undefined) {
      if (find.length > limit) return { path, error: 'Increase maxChars or use a shorter search.' }
      const match = source.indexOf(find, offset)
      if (match < 0) return { path, error: 'Search text not found.' }
      // Keep nearby indentation and labels while reserving space for the entire match.
      const before = Math.min(160, Math.floor(limit / 4), limit - find.length)
      offset = Math.max(offset, match - before)
    }
    return { path, offset, content: source.slice(offset, offset + limit),
      nextOffset: offset + limit < source.length ? offset + limit : null }
  })
}

export const documentPackageTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_doc_package_read', title: 'Read a wireframe package', effect: 'read',
    description: 'Read a wireframe file list and revision by omitting path and reads. Use reads to fetch up to 16 files '
      + 'or targeted YAML excerpts at one revision. The excerpts share a 24,000-character budget equally. '
      + 'For continuation pass nextOffset as offset with revision and omit find. Use that revision for edits.',
    inputSchema: { pageId: z.string().uuid(), path: z.string().max(240).optional(),
      revision: z.number().int().nonnegative().optional(), offset: readOffset.optional(),
      reads: batchReads.optional().describe('Batch reads. Use each entry’s path and offset instead of top-level path or offset.') },
    run: async (context, input) => {
      const admitted = await openMcpDocument(context, input.pageId as string, 'read')
      if ('error' in admitted) return admitted
      const { page } = admitted
      if (page.kind !== 'package' || !page.latestVersion?.body) return { error: 'This document is not a wireframe package.' }
      if (input.revision !== undefined && input.revision !== page.revision) {
        return { error: 'The package changed. Read the needed files again without the old revision.', retryable: true }
      }
      if (input.reads !== undefined) {
        if (input.path !== undefined || input.offset !== undefined) return { error: 'Use reads or path and offset.' }
        const reads = batchReads.parse(input.reads)
        if (input.revision === undefined && reads.some(read => read.offset)) {
          return { error: 'Continuation requires the revision from the first read.' }
        }
        const content = parseDocumentPackage(page.latestVersion.body)
        return { revision: page.revision, reads: readFiles(content.files, reads) }
      }
      const content = parseDocumentPackage(page.latestVersion.body)
      if (input.path === undefined) return {
        revision: page.revision, files: Object.keys(content.files), settings: content.settings,
      }
      if (!Object.hasOwn(content.files, input.path as string)) return { error: 'Package file not found.' }
      const source = content.files[input.path as string]!
      const offset = Number(input.offset ?? 0)
      if (offset && input.revision === undefined) return { error: 'Continuation requires the revision from the first read.' }
      return { revision: page.revision, path: input.path, content: source.slice(offset, offset + FILE_READ_CHARS),
        nextOffset: offset + FILE_READ_CHARS < source.length ? offset + FILE_READ_CHARS : null }
    },
  },
  {
    name: 'nessie_doc_package_edit', title: 'Edit a wireframe package', effect: 'write',
    description: 'Apply atomic wireframe file edits to a read revision. write_file writes a whole file, new or in place '
      + 'of the old one; create_file refuses to write over one. Use edit_files for the same exact replacement in '
      + 'multiple files. Each find must match exactly once per file. Each affected file in edit_files counts '
      + 'toward the 64-operation limit. A conflict requires a fresh read and adapted edits.',
    inputSchema: { pageId: z.string().uuid(), revision: PackageDeltaSchema.shape.revision, operations: editOperations },
    run: async (context, input) => {
      const admitted = await openMcpDocument(context, input.pageId as string, 'write')
      if ('error' in admitted) return admitted
      const operations = editOperations.parse(input.operations)
      const count = operations.reduce((total, operation) =>
        total + (operation.type === 'edit_files' ? operation.paths.length : 1), 0)
      if (count > DOCUMENT_PACKAGE_LIMITS.operations) return { error: 'A package edit may apply at most 64 file operations.' }
      const expanded = operations.flatMap<z.infer<typeof PackageDeltaOperationSchema>>(operation => operation.type === 'edit_files'
        ? operation.paths.map(path => ({ type: 'edit_file', path, find: operation.find, replace: operation.replace }))
        : [operation])
      const parsed = PackageDeltaSchema.safeParse({ revision: input.revision, operations: expanded })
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
