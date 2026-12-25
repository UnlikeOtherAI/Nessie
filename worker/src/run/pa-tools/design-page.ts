import { canWriteSpace, isHtmlFilePage, readHtmlSource, viewerHoldsPageShare, type HtmlSourceRefusal } from '@nessie/knowledge'
import { parseDocumentPackage } from '@nessie/schemas'
import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { recordKnowledgeSpaceRead } from './knowledge-basis.js'
import { ACCESS_DENIED_MESSAGE, openReadablePage, resolveKnowledgeAccessViewers } from './knowledge-page-gate.js'
import { canReadPageVersions, recordPageVersionRead } from './knowledge.js'
import { admitWireframeAuthoring } from './wireframe-authoring.js'

/** Larger files are still previewed and downloaded; an agent does not page through them. */
export const HTML_FILE_EDIT_MAX_BYTES = 2 * 1024 * 1024

export const HTML_SOURCE_REFUSALS: Record<HtmlSourceRefusal, string> = {
  unavailable: 'The file’s saved bytes are unavailable.',
  too_large: 'This HTML file is larger than 2 MiB and cannot be edited here.',
  not_utf8_html: 'Only UTF-8 HTML files can be edited as text.',
  length_mismatch: 'The stored file is incomplete. Ask the person to upload it again.',
}

/** The page a design tool names, past every check a read of it takes. */
const openDesignPage = async (context: BuiltinToolRuntimeContext, pageId: string) => {
  const authoring = await admitWireframeAuthoring(context, pageId)
  const access = await resolveKnowledgeAccessViewers(context)
  const opened = await openReadablePage(context, pageId, access, { allowPersonPageShare: Boolean(authoring) })
  if ('refused' in opened) throw new Error(opened.refused)
  const { page, space, disclosureViewer } = opened
  /** Only a tool that is about to show or change the content asks for this. */
  const admitRead = async (): Promise<void> => {
    if (!(await canReadPageVersions(context, page, disclosureViewer))) throw new Error(ACCESS_DENIED_MESSAGE)
    recordKnowledgeSpaceRead(context, [space])
    await recordPageVersionRead(context, page)
  }
  const assertWrite = async (refusal: string): Promise<void> => {
    const sharedWrite = authoring && await viewerHoldsPageShare(context.prisma, {
      organizationId: page.organizationId, actorType: 'user', page, viewer: access.viewer, minimum: 'edit',
    })
    if ((!canWriteSpace(space, access.viewer) && !sharedWrite) || space.sensitivityTier === 'restricted') {
      throw new Error(refusal)
    }
  }
  return { admitRead, assertWrite, authoring, page, space }
}

/** The HTML file a design tool reads or writes, with its saved text. */
export const openHtmlFile = async (context: BuiltinToolRuntimeContext, pageId: string) => {
  const opened = await openDesignPage(context, pageId)
  const version = opened.page.latestVersion
  if (!isHtmlFilePage(opened.page) || !version?.attachmentId) throw new Error('This document is not an HTML file')
  await opened.admitRead()
  const files = fileServiceFor(context.prisma)
  const source = await readHtmlSource(files, version.attachmentId, opened.page.organizationId, HTML_FILE_EDIT_MAX_BYTES)
  if ('refused' in source) throw new Error(HTML_SOURCE_REFUSALS[source.refused])
  return { ...opened, files, source, text: source.bytes.toString('utf8', source.textStart), version,
    assertWrite: () => opened.assertWrite('You do not have write access to this file') }
}

/** The wireframe package a design tool reads or writes, with its files. */
export const openWireframePackage = async (context: BuiltinToolRuntimeContext, pageId: string) => {
  const opened = await openDesignPage(context, pageId)
  const body = opened.page.kind === 'package' ? opened.page.latestVersion?.body : null
  if (!body) throw new Error('This document is not a wireframe package')
  await opened.admitRead()
  return { ...opened, content: parseDocumentPackage(body),
    assertWrite: () => opened.assertWrite('You do not have write access to this package') }
}
