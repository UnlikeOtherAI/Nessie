import { applyPackageDelta, type LiveDraftMode } from '@nessie/schemas'
import type { DraftFiles } from '../execute/page-draft-source.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { openHtmlFile, openWireframePackage } from './design-page.js'
import { admitWireframeAuthoring, authoringOutputBasis } from './wireframe-authoring.js'

/** A page with more text than this shows its change with the save. */
const PREVIEWED_CHARS = 400_000

/**
 * The files a design call is about to write over, past every check its save
 * takes: the read, the write, the person's own request, and what this turn has
 * read. Null where the change is not shown early: an agent other than the
 * designer saves under its own run's audience, which can still narrow.
 */
export const openDesignDraft = async (
  context: BuiltinToolRuntimeContext,
  toolName: string,
  target: { pageId: string; mode: LiveDraftMode },
): Promise<{ files: DraftFiles; organizationId: string } | null> => {
  if (!context.resolvedBuiltinToolIds?.has(toolName)) return null
  // Opening the page records a read of it, so that comes after this answer.
  if (!await admitWireframeAuthoring(context, target.pageId)) return null
  const html = toolName === 'html_file_edit' ? await openHtmlFile(context, target.pageId) : null
  const wireframe = html ? null : await openWireframePackage(context, target.pageId)
  const { assertWrite, authoring, page } = (html ?? wireframe)!
  if (!authoring) return null
  await assertWrite()
  await authoringOutputBasis(context, page, authoring)
  // A correction is written on top of what the refused call wrote.
  const kept = wireframe && context.pageDrafts?.kept(page.id, page.revision)
  const content = kept ? applyPackageDelta(wireframe.content, { revision: page.revision ?? 0, operations: kept })
    : wireframe?.content
  const files: DraftFiles = html ? new Map([[null, target.mode === 'rewrite' ? '' : html.text]])
    : new Map(Object.entries(content!.files))
  const chars = [...files.values()].reduce((total, text) => total + text.length, 0)
  return chars > PREVIEWED_CHARS ? null : { files, organizationId: page.organizationId }
}
