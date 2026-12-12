import {
  BROWSER_LOGIN_REQUEST_TOOL_ID,
  buildBrowserbaseSetupPrompt,
  CARD_POST_TOOL_ID,
} from '@nessie/runtime'

/**
 * The one line that tells an agent it can post cards.
 *
 * Structural, from toolset facts only: it appears exactly when `card_post` is
 * in the run's resolved builtin ids, so an agent whose `toolPolicy` disables
 * the tool is never told about a capability its toolset withholds. It never
 * reads message content.
 */
export const hasCardPromptTools = (toolIds: ReadonlySet<string>): boolean =>
  toolIds.has(CARD_POST_TOOL_ID)

export const browserLoginRequestPromptTools = (toolIds: ReadonlySet<string>): boolean =>
  toolIds.has(BROWSER_LOGIN_REQUEST_TOOL_ID)

export const buildAgentCardsBlock = (
  facts: {
    hasCardTool: boolean
    hasAccountConnectionsTool?: boolean
    hasBrowserLoginRequestTool?: boolean
    /** `agent_tool_access_set` resolved: this run grants browser tools itself. */
    canGrantBrowserTools?: boolean
    /** A global specialist whose toolset the deployment fixes; excludes the PA. */
    ownToolsetFixed?: boolean
  },
): string => {
  const card = facts.hasCardTool
    ? (
    'Use card_post for structured choices, forms and secure secret capture. Card actions return here. '
    + 'Simple questions stay in chat unless a workflow requires a card. Use the card’s message field for context and next steps.'
    )
    : ''
  return [card, buildBrowserbaseSetupPrompt(facts)].filter(Boolean).join('\n\n')
}
