import { wireframeAuthoringProvider } from './wireframe-authoring.js'
import { z } from 'zod'
import { editDocumentPackage } from '@nessie/knowledge'
import { packageDraftRevision, PackageDeltaSchema, PackagePathSchema, type DocumentPackage } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { MAX_TOOL_RESULT_CHARS } from '../tool-util.js'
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
/** What stays free of a result, for what the last look over it may put in. */
const SPARE_CHARS = 500
/**
 * A small package in one read. Whole files only: a file left out is read by its
 * path. `beside` is what the result says besides them. A result over the cap is
 * cut in the middle, and a model would write a file with that cut back whole.
 */
const filesThatFit = (files: Record<string, string>, maxChars: number, beside: unknown): Record<string, string> => {
  let left = Math.min(maxChars, MAX_TOOL_RESULT_CHARS - SPARE_CHARS - JSON.stringify(beside).length)
  return Object.fromEntries(Object.entries(files).filter((file) => {
    const size = JSON.stringify(file).length
    const fits = size <= left
    if (fits) left -= size
    return fits
  }))
}

/** The whole of a small wireframe, with everything a first change of it needs. */
export const packageOverview = (
  page: { id: string; revision?: number }, content: DocumentPackage, maxChars: number,
) => {
  const about = { pageId: page.id, revision: page.revision, mode: content.settings.mode,
    files: Object.keys(content.files), guide: WIREFRAME_GUIDE }
  return { ...about, content: filesThatFit(content.files, maxChars, { ...about, next: NEXT }), next: NEXT }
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
    if (file === undefined) return result(packageOverview(page, content, maxChars))
    return result({ pageId: page.id, revision: page.revision, mode: content.settings.mode,
      path, offset, totalChars: file.length, content: file.slice(offset, offset + maxChars),
      nextOffset: offset + maxChars < file.length ? offset + maxChars : null })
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
