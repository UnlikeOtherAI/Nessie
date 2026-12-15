import type { TableExportToolInput } from '@nessie/schemas'
import type { TableExportFile } from '@nessie/team-data'
import { attributionFromActorContext } from '@nessie/runtime'

import { fileServiceFor } from '../file-service.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { versionDisclosureFromConsumedSources } from './knowledge-basis.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { postAgentArtifactMessage } from './message-delivery.js'
import { openSpreadsheetSpace } from './spreadsheet-access.js'

/*
 * Where `table_export`'s file goes, the way `sheet_export` delivers one
 * (docs/plans/2026-11-17-team-databases/data-and-queries.md → "Export"):
 * stored through the one FileService, then posted in this conversation, or
 * with `saveTo` filed in Documents under the same space rules a spreadsheet
 * an agent creates is. Either carries the run's disclosure basis, so the
 * rows it holds reach only the readers its sources allow.
 */

type Delivered = Record<string, unknown>

const saveToDocuments = async (
  context: BuiltinToolRuntimeContext, file: TableExportFile, saveTo: NonNullable<TableExportToolInput['saveTo']>,
): Promise<Delivered> => {
  const space = await openSpreadsheetSpace(context, saveTo.spaceId)
  const organizationId = String(context.channel.organizationId)
  const { attachment } = await fileServiceFor(context.prisma).store({
    attribution: attributionFromActorContext(context.actorContext),
    body: file.body, filename: file.filename, mime: file.mime, organizationId,
    scope: { projectId: space.projectId, spaceId: space.id, teamId: space.teamId },
    uploaderId: context.actorContext.actor.actorId,
  })
  const page = await createWorkerKnowledgeProvider(context).createPage({
    attachmentId: attachment.id, authorId: context.agentId, authorType: 'agent', changeComment: null,
    createdBy: context.agentId, kind: 'file', ...versionDisclosureFromConsumedSources(context),
    organizationId, parentPageId: saveTo.parentPageId, projectId: space.projectId, spaceId: space.id,
    summary: null, taskId: null, title: file.filename,
  })
  return { saved: true, pageId: page.id, spaceId: space.id, attachmentId: attachment.id }
}

const postInConversation = async (
  context: BuiltinToolRuntimeContext, file: TableExportFile, table: { name: string; projectId: string | null },
): Promise<Delivered> => {
  const { attachment } = await fileServiceFor(context.prisma).store({
    attribution: attributionFromActorContext(context.actorContext),
    body: file.body, filename: file.filename, mime: file.mime, organizationId: String(context.channel.organizationId),
    scope: { projectId: table.projectId, teamId: resolveRunTeamId(context) },
    // The admitted requester, as `sheet_export` names it; never an owner from the model's arguments.
    uploaderId: resolveEffectiveUserId(context),
  })
  try {
    const posted = await postAgentArtifactMessage(context, {
      attachmentIds: [attachment.id], threadId: context.run.threadId,
      content: `Export of the table “${table.name}”, ${file.rows} ${file.rows === 1 ? 'row' : 'rows'}.`,
    })
    return { posted: true, attachmentId: attachment.id, detail: posted.outputPreview }
  } catch (error) {
    // The file is stored; say so with its id rather than losing it with the post.
    return { posted: false, attachmentId: attachment.id, downloadUrl: `/api/attachments/${attachment.id}`,
      error: error instanceof Error ? error.message : String(error) }
  }
}

/** Deliver an export's file: to Documents with `saveTo`, else into this conversation. */
export const deliverTableExport = (
  context: BuiltinToolRuntimeContext, input: TableExportToolInput, file: TableExportFile,
  table: { name: string; projectId: string | null },
): Promise<Delivered> => input.saveTo
  ? saveToDocuments(context, file, input.saveTo)
  : postInConversation(context, file, table)
