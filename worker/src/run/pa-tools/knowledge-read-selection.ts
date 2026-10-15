import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/** A delivered public email review never borrows an owner's private pending documents. */
export const publishedOnlyKnowledgeRead = (
  context: BuiltinToolRuntimeContext, requested?: boolean,
): boolean => requested === true || Boolean(context.runContext?.emailTriggerReply)
  || (context.runContext?.mailAutomation === true
  && context.runContext.channel.visibility === 'public')
