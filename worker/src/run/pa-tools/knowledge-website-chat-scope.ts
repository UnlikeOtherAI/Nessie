import { loadWebsiteChatConversationFolders } from '../execute/website-chat-answer-spaces.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/*
 * The fence on a website visitor's wake
 * (docs/plans/2026-10-16-website-chat/api.md → "The public-run boundary").
 * `kb_search`, `kb_page_read` and `kb_list` resolve only inside the folders
 * the channel names (`RunContext.websiteChatAnswerSpaceIds`), whatever else
 * the agent may read, and refuse anything outside them in words the model can
 * pass on to the visitor. Every other run carries no fence. The channel's
 * choice is also what lets its agent read those folders
 * (`websiteChatAnswerReadGrant`): an agent on a Clients channel is bound only
 * to the channel's room, which reaches no team folder. A read still passes the
 * team and restricted gates and still feeds the disclosure sink.
 */

/** A page or folder outside the channel's folders. Never names what is there. */
export const FOLDER_NOT_ON_THIS_CHANNEL = 'That document is not in the folders this chat answers from, so it '
  + 'cannot be used here. Answer from those folders, or hand the conversation to a person.'

/** A channel that names no folder: there is nothing to read. */
export const NO_FOLDERS_ON_THIS_CHANNEL = 'This chat answers from no document folders, so there is nothing to '
  + 'search or read. Hand the conversation to a person for anything you cannot answer from the conversation.'

/** The run's folder fence, or null when the run is not a website visitor's wake. */
export const websiteChatAnswerSpaceIds = (context: Pick<BuiltinToolRuntimeContext, 'runContext'>): readonly string[] | null =>
  context.runContext?.websiteChatAnswerSpaceIds ?? null

/** Whether the run may read inside this space: always, unless a fence leaves it out. */
export const websiteChatSpaceAllowed = (context: BuiltinToolRuntimeContext, spaceId: string): boolean => {
  const fence = websiteChatAnswerSpaceIds(context)
  return fence === null || fence.includes(spaceId)
}

/** Why the fence refuses a read in this space, or null when it does not. */
export const websiteChatSpaceRefusal = (
  context: Pick<BuiltinToolRuntimeContext, 'runContext'>, spaceId: string,
): string | null => {
  const fence = websiteChatAnswerSpaceIds(context)
  if (fence === null || fence.includes(spaceId)) return null
  return fence.length === 0 ? NO_FOLDERS_ON_THIS_CHANNEL : FOLDER_NOT_ON_THIS_CHANNEL
}

/**
 * The folders this call may read because the channel lists them: the run's
 * fence kept only where the live widget record still lists a live, team-wide,
 * unrestricted folder of the endpoint's team, re-read on every call so a folder
 * taken off the page stops being read at once. Empty for every other run.
 */
export const websiteChatAnswerReadGrant = async (
  context: Pick<BuiltinToolRuntimeContext, 'runContext' | 'prisma'>,
): Promise<ReadonlySet<string>> => {
  const fence = websiteChatAnswerSpaceIds(context)
  const conversationId = context.runContext?.commsConversationId ?? null
  if (!fence || fence.length === 0 || !conversationId) return new Set()
  const live = await loadWebsiteChatConversationFolders(context.prisma, conversationId)
  return new Set((live ?? []).map((folder) => folder.id).filter((id) => fence.includes(id)))
}

/** A fence that names no folder: the read is refused before anything is looked up. */
export const websiteChatHasNoFolders = (context: BuiltinToolRuntimeContext): boolean =>
  websiteChatAnswerSpaceIds(context)?.length === 0
