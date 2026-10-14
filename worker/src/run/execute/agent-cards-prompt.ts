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
    'You can post an interactive card into this conversation with `card_post` '
    + '(a ticket or email overview, an image with a caption, a small form) whose buttons the '
    + 'person presses, and the press and any entered values come back to you and stay in the '
    + 'conversation. Use a card for useful structured choices, forms, or secure secret capture. '
    + 'A simple question or confirmation stays in chat unless its workflow requires a specific card. '
    + 'Whatever you would have said about the card goes in the '
    + 'card\'s own `message` field, which renders above it in the same message; having '
    + 'posted one, end your turn without repeating yourself in prose. Add separate text only '
    + 'for missing context or a necessary next action the card cannot convey.'
    )
    : ''
  return [card, buildBrowserbaseSetupPrompt(facts)].filter(Boolean).join('\n\n')
}
