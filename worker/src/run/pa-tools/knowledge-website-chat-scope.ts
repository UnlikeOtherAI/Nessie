import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/*
 * The fence on a website visitor's wake
 * (docs/plans/2026-10-16-website-chat/api.md → "The public-run boundary").
 * `kb_search`, `kb_page_read` and `kb_list` resolve only inside the folders
 * the channel names (`RunContext.websiteChatAnswerSpaceIds`), whatever else
 * the agent may read, and refuse anything outside them in words the model can
 * pass on to the visitor. Every other run carries no fence. A read inside the
 * fence still passes every access gate and still feeds the disclosure sink:
 * the fence only ever takes away.
 */

/** A page or folder outside the channel's folders. Never names what is there. */
export const FOLDER_NOT_ON_THIS_CHANNEL = 'That document is not in the folders this chat answers from, so it '
  + 'cannot be used here. Answer from those folders, or hand the conversation to a person.'

/** A channel that names no folder: there is nothing to read. */
export const NO_FOLDERS_ON_THIS_CHANNEL = 'This chat answers from no document folders, so there is nothing to '
  + 'search or read. Hand the conversation to a person for anything you cannot answer from the conversation.'

/** The run's folder fence, or null when the run is not a website visitor's wake. */
export const websiteChatAnswerSpaceIds = (context: BuiltinToolRuntimeContext): readonly string[] | null =>
  context.runContext?.websiteChatAnswerSpaceIds ?? null

/** Whether the run may read inside this space: always, unless a fence leaves it out. */
export const websiteChatSpaceAllowed = (context: BuiltinToolRuntimeContext, spaceId: string): boolean => {
  const fence = websiteChatAnswerSpaceIds(context)
  return fence === null || fence.includes(spaceId)
}

/** Why the fence refuses a read in this space, or null when it does not. */
export const websiteChatSpaceRefusal = (context: BuiltinToolRuntimeContext, spaceId: string): string | null => {
  const fence = websiteChatAnswerSpaceIds(context)
  if (fence === null || fence.includes(spaceId)) return null
  return fence.length === 0 ? NO_FOLDERS_ON_THIS_CHANNEL : FOLDER_NOT_ON_THIS_CHANNEL
}

/** A fence that names no folder: the read is refused before anything is looked up. */
export const websiteChatHasNoFolders = (context: BuiltinToolRuntimeContext): boolean =>
  websiteChatAnswerSpaceIds(context)?.length === 0
