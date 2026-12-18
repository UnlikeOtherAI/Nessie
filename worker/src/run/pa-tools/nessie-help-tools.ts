import { nessieHelp, type NessieHelp } from '@nessie/runtime'
import {
  appPageAt,
  isPersonAuthoredMessageMetadata,
  NESSIE_HELP_TOOL,
  NESSIE_OPEN_PAGE_TOOL,
  NessieHelpInputSchema,
  NessieOpenPageInputSchema,
  WsScopeSchema,
} from '@nessie/schemas'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'

/**
 * `nessie_help`: the steps from the published guide, in the person's language,
 * and the pages to open (docs/standards/help-and-navigation.md).
 */
export const runNessieHelpTool = async (
  input: Record<string, unknown>,
  help: NessieHelp = nessieHelp,
): Promise<ToolExecutionResult> => {
  const args = NessieHelpInputSchema.parse(input)
  const answer = await help(args)
  return {
    inputSummary: args.query ?? args.section ?? 'All pages and topics',
    outputPreview: JSON.stringify({
      ...answer,
      ...(answer.guideAvailable ? {} : {
        note: 'The guide cannot be read right now. Answer from the pages, and say so when they do not settle it.',
      }),
    }),
    toolName: NESSIE_HELP_TOOL,
  }
}

/**
 * `nessie_open_page`: takes the person who is talking to the agent to a page,
 * on the screen they last wrote from. Only that person's own signed-in windows
 * hear of it, and only the window that sent the message acts on it, so nothing
 * here grants access: the page reads as it would had they pressed its link.
 */
export const runNessieOpenPageTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { page } = NessieOpenPageInputSchema.parse(input)
  const member = await resolveLiveActingMember(context)
  // Where they are now is where their newest message came from; the one that
  // started a long run may have been sent from another device.
  const latest = await context.prisma.message.findFirst({
    where: { threadId: context.run.threadId, userId: member.userId, role: 'user', deletedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, metadata: true },
  })
  if (!latest || !isPersonAuthoredMessageMetadata(latest.metadata)) {
    throw new Error('A page can only be opened for the person who is writing to you here.')
  }
  await context.realtimeTransport.publishWs([WsScopeSchema.parse({
    kind: 'user', userId: member.userId, organizationId: member.organizationId, teamId: member.teamId,
  })], { event: 'page.open', data: { messageId: latest.id, threadId: context.run.threadId, path: page } })
  return {
    inputSummary: appPageAt(page)?.name ?? page,
    outputPreview: JSON.stringify({
      asked: page,
      note: 'Their screen was asked to open it. It opens only where they wrote from and still have this '
        + 'conversation open, so link the page in your reply as well.',
    }),
    toolName: NESSIE_OPEN_PAGE_TOOL,
  }
}
