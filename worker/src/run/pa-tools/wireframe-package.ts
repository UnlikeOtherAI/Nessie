import { admitWireframeAuthoring, wireframeAuthoringProvider } from './wireframe-authoring.js'
import { z } from 'zod'
import { canWriteSpace, editDocumentPackage, viewerHoldsPageShare } from '@nessie/knowledge'
import { PackageDeltaSchema, PackagePathSchema, parseDocumentPackage } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { openReadablePage, ACCESS_DENIED_MESSAGE, resolveKnowledgeAccessViewers } from './knowledge-page-gate.js'
import { canReadPageVersions, recordPageVersionRead } from './knowledge.js'
import { recordKnowledgeSpaceRead } from './knowledge-basis.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { createAgentPresencePublisher, writingInPage } from './collaboration-presence.js'

const ReadSchema = z.object({ pageId: z.string().uuid(), path: PackagePathSchema.optional(),
  offset: z.number().int().min(0).max(131072).default(0),
  maxChars: z.number().int().min(1).max(16000).default(12000),
}).strict()
const EditSchema = PackageDeltaSchema.extend({ pageId: z.string().uuid() })

const GUIDE = [
  'Files live under content/. Preserve the existing project’s schema and IDs.',
  'Every YAML document has documentType, specVersion: "1.1", and id.',
  'manifest.yaml: documentType: manifest; manifest contains projectId, name and schemaVersion.',
  'sitemap.yaml: documentType: sitemap; routes: [{id: home, path: /, page: home}], defaultTemplate: main.',
  'templates.yaml: documentType: templates; templates maps IDs to layout and regions.',
  'A region has id and kind: slot or persistent. Persistent regions contain children.',
  'pages/home.yaml: documentType: page; id: home; page: {id: home, template: main,',
  'viewport: {device: web}, slots: [{slotId: main, content: [nodes]}]}.',
  'Nodes have id, component, props; containers use children and layout.',
  'Heading uses props: {text: "Title", level: 1}; paragraph/text use props.text; button uses props.label.',
  'A button links through interaction: [{type: navigation, targetRoute: route_id}].',
  'Layout examples: {type: stack, gap: 16, padding: 24} or {type: row, gap: 12}.',
  'Keep reusable modules under content/components/ (the Components folder).',
  'components.yaml imports modules: imports: {shared: components/footer.yaml}; components: {}.',
  'Each module has documentType: components and components: {footer: {root: reusable_node}}.',
  'Use shared.footer after that import. Page imports are relative: ../components/footer.yaml.',
  'Read the available wireframe-authoring skill for YAML, imports and verification guidance.',
  'Instantiate one with {id: unique_instance_id, use: component_id}. Edit its definition for a shared change.',
  'Use normal YAML, never HTML or scripts. Read the relevant existing files before changing them.',
].join('\n')

export const runWireframePackageTool = async (
  toolName: 'wireframe_package_read' | 'wireframe_package_edit',
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const input = toolName === 'wireframe_package_read' ? ReadSchema.parse(args) : EditSchema.parse(args)
  const authoring = await admitWireframeAuthoring(context, input.pageId)
  const access = await resolveKnowledgeAccessViewers(context)
  const opened = await openReadablePage(context, input.pageId, access, { allowPersonPageShare: Boolean(authoring) })
  if ('refused' in opened) throw new Error(opened.refused)
  const { page, space, disclosureViewer } = opened
  if (page.kind !== 'package' || !page.latestVersion?.body) throw new Error('This document is not a wireframe package')
  if (!(await canReadPageVersions(context, page, disclosureViewer))) throw new Error(ACCESS_DENIED_MESSAGE)
  recordKnowledgeSpaceRead(context, [space])
  await recordPageVersionRead(context, page)
  const content = parseDocumentPackage(page.latestVersion.body)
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
        : { files: Object.keys(content.files), guide: GUIDE }) })
  }
  const sharedWrite = authoring && await viewerHoldsPageShare(context.prisma, {
    organizationId: page.organizationId, actorType: 'user', page, viewer: access.viewer, minimum: 'edit',
  })
  if ((!canWriteSpace(space, access.viewer) && !sharedWrite) || space.sensitivityTier === 'restricted') {
    throw new Error('You do not have write access to this package')
  }
  const edit = EditSchema.parse(input)
  const delta = { revision: edit.revision, operations: edit.operations }
  const firstFile = delta.operations.find(operation => operation.type !== 'set_mode')
  return writingInPage(context, page, firstFile && 'path' in firstFile ? { kind: 'file', path: firstFile.path } : null,
    async () => {
      const provider = authoring ? await wireframeAuthoringProvider(context, page, authoring)
        : createWorkerKnowledgeProvider(context)
      const updated = await editDocumentPackage(provider, page, {
        authorId: context.agentId, authorType: 'agent', delta,
      })
      return result({ pageId: page.id, revision: updated.revision, saved: true })
    })
}
