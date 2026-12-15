import { z } from 'zod'
import { canReadSpace, canWriteSpace, createNativeKnowledgeProvider,
  ensureKnowledgeFolder, loadKnowledgeFolderAudience } from '@nessie/knowledge'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { buildSpaceViewerPrincipal } from './access.js'
import { resolveKnowledgeAccessViewers } from './knowledge-access-viewers.js'
import { websiteChatSpaceRefusal } from './knowledge-website-chat-scope.js'
import { formatNessieResourceLink } from '../nessie-resource-link.js'
import { recordKnowledgeSpaceRead } from './knowledge-basis.js'
import { assertFolderNamePublication } from './knowledge-folder-publication.js'

const FolderInput = z.object({
  spaceId: z.string().uuid(), parentPageId: z.string().uuid().optional(), title: z.string().trim().min(1).max(200),
}).strict()

/** A folder is the same native node people create in Documents; it carries no content version. */
export const runKbFolderCreateTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = FolderInput.parse(input)
  const refusal = websiteChatSpaceRefusal(context, args.spaceId)
  if (refusal) throw new Error(refusal)
  if (context.runContext?.emailTriggerReply) {
    throw new Error('Automatic email replies cannot create Documents folders.')
  }
  const { viewer } = await resolveKnowledgeAccessViewers(context)
  const destination = await createNativeKnowledgeProvider(context.prisma).getSpace(
    String(context.channel.organizationId), args.spaceId)
  if (!destination || !canReadSpace(destination, viewer) || !canWriteSpace(destination, viewer)) {
    throw new Error('The folder or its Documents space is not accessible.')
  }
  const audience = await loadKnowledgeFolderAudience(context.prisma, destination)
  await assertFolderNamePublication(context, destination, audience)
  const principal = buildSpaceViewerPrincipal(context)
  if (principal.actorType === 'service') throw new Error('Folder creation requires a person or an agent.')
  const { page, space, reused } = await ensureKnowledgeFolder(context.prisma, {
    ...args, organizationId: String(context.channel.organizationId), createdBy: context.agentId,
    viewer, principal, expectedAudience: audience.key,
  })
  recordKnowledgeSpaceRead(context, [space])
  const link = formatNessieResourceLink({ kind: 'document', name: page.title,
    spaceId: page.spaceId, id: page.id })
  return { toolName: 'kb_folder_create', inputSummary: `spaceId=${args.spaceId}`,
    outputPreview: `${reused ? 'Reused' : 'Created'} folder ${link}. pageId=${page.id}; spaceId=${page.spaceId}. `
      + 'Use this pageId as parentPageId when composing documents inside it.' }
}
