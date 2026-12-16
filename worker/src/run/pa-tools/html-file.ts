import { Readable } from 'node:stream'
import { z } from 'zod'
import { canWriteSpace, isExtractableUpload, isHtmlFilePage, KnowledgeFileVersionConflictError,
  knowledgeExtractJobKey, readHtmlSource, viewerHoldsPageShare, type HtmlSourceRefusal } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { DOCUMENT_INDEX_TOPIC } from '@nessie/schemas'
import { enqueueQueueJob } from '../../queue.js'
import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { announcePageRead, writingInPage } from './collaboration-presence.js'
import { recordKnowledgeSpaceRead } from './knowledge-basis.js'
import { ACCESS_DENIED_MESSAGE, openReadablePage, resolveKnowledgeAccessViewers } from './knowledge-page-gate.js'
import { buildWorkerKnowledgeOrigin, createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { canReadPageVersions, recordPageVersionRead } from './knowledge.js'
import { admitWireframeAuthoring, wireframeAuthoringProvider } from './wireframe-authoring.js'

/** Larger files are still previewed and downloaded; an agent does not page through them. */
export const HTML_FILE_EDIT_MAX_BYTES = 2 * 1024 * 1024
const EXCERPT_CHARS = 160
const MAX_MATCHES = 8

const ReadSchema = z.object({ pageId: z.string().uuid(),
  versionId: z.string().uuid().optional(), draftRevision: z.number().int().nonnegative().optional(),
  find: z.string().min(1).max(2000).optional(),
  offset: z.number().int().min(0).max(HTML_FILE_EDIT_MAX_BYTES).default(0),
  maxChars: z.number().int().min(1).max(16000).default(12000),
}).strict()
const EditSchema = z.object({ pageId: z.string().uuid(), versionId: z.string().uuid(),
  draftRevision: z.number().int().nonnegative().optional(),
  edits: z.array(z.object({ find: z.string().min(1).max(20000), replace: z.string().max(60000) }).strict())
    .min(1).max(32).optional(),
  content: z.string().min(1).max(HTML_FILE_EDIT_MAX_BYTES).optional(),
  changeComment: z.string().trim().max(200).optional(),
}).strict().refine(input => (input.edits === undefined) !== (input.content === undefined),
  'Supply either edits or content, not both.')

const REFUSALS: Record<HtmlSourceRefusal, string> = {
  unavailable: 'The file’s saved bytes are unavailable.',
  too_large: 'This HTML file is larger than 2 MiB and cannot be edited here.',
  not_utf8_html: 'Only UTF-8 HTML files can be edited as text.',
  length_mismatch: 'The stored file is incomplete. Ask the person to upload it again.',
}

const occurrences = (text: string, find: string): number[] => {
  const found: number[] = []
  for (let at = text.indexOf(find); at >= 0 && found.length <= MAX_MATCHES; at = text.indexOf(find, at + 1)) {
    found.push(at)
  }
  return found
}

/** Each edit sees the text the edits before it left, and must name exactly one place in it. */
export const applyHtmlEdits = (text: string, edits: readonly { find: string; replace: string }[]): string =>
  edits.reduce((current, edit, index) => {
    const found = occurrences(current, edit.find)
    if (found.length === 0) throw new Error(`Edit ${index + 1}: that text is not in the file. Read it again.`)
    if (found.length > 1) {
      throw new Error(`Edit ${index + 1}: that text occurs more than once. Include more of the text around it.`)
    }
    return current.slice(0, found[0]!) + edit.replace + current.slice(found[0]! + edit.find.length)
  }, text)

/** Every place a literal occurs, with enough of its surroundings to tell the places apart. */
export const locateInHtml = (text: string, find: string) => {
  const found = occurrences(text, find)
  return {
    matches: found.slice(0, MAX_MATCHES).map(offset => ({ offset,
      excerpt: text.slice(Math.max(0, offset - EXCERPT_CHARS), offset + find.length + EXCERPT_CHARS) })),
    more: found.length > MAX_MATCHES,
  }
}

export const runHtmlFileTool = async (
  toolName: 'html_file_read' | 'html_file_edit',
  context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const input = toolName === 'html_file_read' ? ReadSchema.parse(args) : EditSchema.parse(args)
  const authoring = await admitWireframeAuthoring(context, input.pageId)
  const access = await resolveKnowledgeAccessViewers(context)
  const opened = await openReadablePage(context, input.pageId, access, { allowPersonPageShare: Boolean(authoring) })
  if ('refused' in opened) throw new Error(opened.refused)
  const { page, space, disclosureViewer } = opened
  const version = page.latestVersion
  if (!isHtmlFilePage(page) || !version?.attachmentId) throw new Error('This document is not an HTML file')
  if (!(await canReadPageVersions(context, page, disclosureViewer))) throw new Error(ACCESS_DENIED_MESSAGE)
  recordKnowledgeSpaceRead(context, [space])
  await recordPageVersionRead(context, page)
  const files = fileServiceFor(context.prisma)
  const source = await readHtmlSource(files, version.attachmentId, page.organizationId, HTML_FILE_EDIT_MAX_BYTES)
  if ('refused' in source) throw new Error(REFUSALS[source.refused])
  const text = source.bytes.toString('utf8', source.textStart)
  const result = (value: unknown): ToolExecutionResult => ({
    toolName, inputSummary: `pageId=${page.id}`, outputPreview: JSON.stringify(value),
  })
  const saved = { pageId: page.id, title: page.title, versionId: version.id,
    draftRevision: version.draftRevision ?? 0, versionNumber: version.versionNumber }
  if (toolName === 'html_file_read') {
    const read = ReadSchema.parse(input)
    const { find, offset, maxChars } = read
    if ((read.versionId !== undefined && read.versionId !== saved.versionId)
      || (read.draftRevision !== undefined && read.draftRevision !== saved.draftRevision)
      || (offset > 0 && saved.draftRevision > 0
        && (read.versionId === undefined || read.draftRevision === undefined))) {
      throw new Error('The draft changed. Read it again from offset zero.')
    }
    // The people in the file see the designer there, as they see each other.
    await announcePageRead(context, page)
    return result({ ...saved, totalChars: text.length, ...(find !== undefined ? locateInHtml(text, find)
      : { offset, content: text.slice(offset, offset + maxChars),
        nextOffset: offset + maxChars < text.length ? offset + maxChars : null }) })
  }
  const sharedWrite = authoring && await viewerHoldsPageShare(context.prisma, {
    organizationId: page.organizationId, actorType: 'user', page, viewer: access.viewer, minimum: 'edit',
  })
  if ((!canWriteSpace(space, access.viewer) && !sharedWrite) || space.sensitivityTier === 'restricted') {
    throw new Error('You do not have write access to this file')
  }
  const edit = EditSchema.parse(input)
  if (edit.versionId !== version.id || (edit.draftRevision ?? 0) !== saved.draftRevision) {
    throw new Error('The file has a newer version. Read it again and adapt your edits.')
  }
  const next = edit.content ?? applyHtmlEdits(text, edit.edits ?? [])
  if (next === text) throw new Error('Those edits leave the file unchanged.')
  const bytes = Buffer.concat([source.bytes.subarray(0, source.textStart), Buffer.from(next, 'utf8')])
  if (bytes.length > HTML_FILE_EDIT_MAX_BYTES) throw new Error(REFUSALS.too_large)
  const attribution = attributionFromActorContext(context.actorContext)
  // The people in the file see the designer changing it while the version is written.
  return writingInPage(context, page, null, async () => {
    const { attachment } = await files.store({ attribution, body: Readable.from([bytes]),
      filename: source.filename, mime: source.mime, organizationId: page.organizationId,
      scope: { projectId: space.projectId, spaceId: space.id, teamId: space.teamId },
      uploaderId: context.actorContext.actor.actorId })
    try {
      const provider = authoring ? await wireframeAuthoringProvider(context, page, authoring)
        : createWorkerKnowledgeProvider(context)
      const written = await provider.addFileVersion({ organizationId: page.organizationId, pageId: page.id,
        attachmentId: attachment.id, authorId: context.agentId, authorType: 'agent',
        changeComment: edit.changeComment || null, expectedLatestVersionId: version.id,
        expectedDraftRevision: saved.draftRevision,
        expectedSpaceId: space.id, invalidateHtmlPreview: true })
      if (!written) throw new Error('This file is no longer available')
      if (written.releasedAttachmentId) {
        await files.delete(written.releasedAttachmentId, page.organizationId, attribution, undefined,
          { onlyUnreferenced: true })
          .catch(() => undefined)
      }
      const origin = buildWorkerKnowledgeOrigin(context)
      // Search reads the extracted text. A failed enqueue leaves the saved version unindexed, never unsaved.
      if (origin && isExtractableUpload(source.filename, source.mime)) {
        await enqueueQueueJob(context.prisma, { topic: DOCUMENT_INDEX_TOPIC,
          idempotencyKey: knowledgeExtractJobKey(page.id, written.id)
            + (written.draftRevision ? `:draft:${written.draftRevision}` : ''),
          payload: { organizationId: page.organizationId, pageId: page.id, versionId: written.id,
            attachmentId: attachment.id, origin } }).catch(() => undefined)
      }
      return result({ pageId: page.id, versionId: written.id, versionNumber: written.versionNumber,
        draftRevision: written.draftRevision, saved: true })
    } catch (error) {
      await files.delete(attachment.id, page.organizationId, attribution, undefined, { onlyUnreferenced: true })
        .catch(() => undefined)
      if (error instanceof KnowledgeFileVersionConflictError) {
        throw new Error('Someone saved a newer version first. Read the file again and adapt your edits.')
      }
      throw error
    }
  })
}
