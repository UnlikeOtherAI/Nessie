import { wireframeAuthoringProvider } from './wireframe-authoring.js'
import { z } from 'zod'
import { editDocumentPackage } from '@nessie/knowledge'
import { packageDraftRevision, PackageDeltaSchema, PackagePathSchema } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { openWireframePackage } from './design-page.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { createAgentPresencePublisher, writingInPage } from './collaboration-presence.js'
import { changeToSave } from './wireframe-change.js'
import { WIREFRAME_GUIDE } from './wireframe-guide.js'

const ReadSchema = z.object({ pageId: z.string().uuid(), path: PackagePathSchema.optional(),
  offset: z.number().int().min(0).max(131072).default(0),
  maxChars: z.number().int().min(1).max(24000).default(24000),
}).strict()
const EditSchema = PackageDeltaSchema.extend({
  pageId: z.string().uuid(),
  files: z.string().default(''),
  operations: z.array(PackageDeltaSchema.shape.operations.element).default([]),
})
/** Last in the read, where a model still has it in mind when it begins to think. */
const NEXT = 'This is all you need. The person looks at the page and sees nothing change until your save begins: name '
  + 'the pages to yourself in a line, then write them in the call, not before it.'
/** A small package in one read. Whole files only: a file left out is read by its path. */
const filesThatFit = (files: Record<string, string>, maxChars: number): Record<string, string> => {
  let left = maxChars
  return Object.fromEntries(Object.entries(files).filter(([path, text]) => {
    const fits = path.length + text.length <= left
    if (fits) left -= path.length + text.length
    return fits
  }))
}

export const runWireframePackageTool = async (
  toolName: 'wireframe_package_read' | 'wireframe_package_edit',
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const input = toolName === 'wireframe_package_read' ? ReadSchema.parse(args) : EditSchema.parse(args)
  const { assertWrite, authoring, content, page } = await openWireframePackage(context, input.pageId)
  const result = (value: unknown): ToolExecutionResult => ({
    toolName, inputSummary: `pageId=${page.id}`, outputPreview: JSON.stringify(value),
  })
  if (toolName === 'wireframe_package_read') {
    const { path, offset, maxChars } = ReadSchema.parse(input)
    const file = path && Object.hasOwn(content.files, path) ? content.files[path] : undefined
    if (path && file === undefined) throw new Error('That package file does not exist')
    await createAgentPresencePublisher(context, { resourceId: page.id, surface: 'wireframe', canWrite: false })
      .announce({ mode: 'reading', anchor: path ? { kind: 'file', path } : null })
    return result({ pageId: page.id, revision: page.revision, mode: content.settings.mode,
      ...(file !== undefined ? { path, offset, totalChars: file.length,
        content: file.slice(offset, offset + maxChars),
        nextOffset: offset + maxChars < file.length ? offset + maxChars : null }
        : {
          files: Object.keys(content.files), guide: WIREFRAME_GUIDE,
          content: filesThatFit(content.files, maxChars),
          next: NEXT,
        }) })
  }
  await assertWrite()
  const edit = EditSchema.parse(input)
  const { delta, unused } = changeToSave(context, page, content, edit)
  const firstFile = delta.operations.find(operation => operation.type !== 'set_mode')
  return writingInPage(context, page, firstFile && 'path' in firstFile ? { kind: 'file', path: firstFile.path } : null,
    async () => {
      const provider = authoring ? await wireframeAuthoringProvider(context, page, authoring)
        : createWorkerKnowledgeProvider(context)
      const updated = await editDocumentPackage(provider, page, {
        authorId: context.agentId, authorType: 'agent', delta,
      })
      await context.pageDrafts?.saved(context.toolCallId, packageDraftRevision(updated.revision))
      return result({ pageId: page.id, revision: updated.revision, saved: true,
        // Said, because the change it stands for may have been meant.
        ...(unused.length > 0 ? { notFoundInTheNewText: unused } : {}) })
    })
}
