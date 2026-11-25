// The projected graph and viewer card contracts are shared by renderers.
// API projection and integration service schemas have their own entry points.
export {
  AGENT_CARD_DEFAULT_INPUT_MAX_CHARS,
  AGENT_CARD_OWN_ANSWER_MAX_CHARS,
  AgentCardMessageMetadataSchema,
  AgentCardPresenterSchema,
  AgentCardRespondBodySchema,
  AgentCardRespondResultSchema,
  agentCardFieldIsVisible,
  choiceAllowsOwnAnswer,
  findQuickAnswerChoice,
  type AgentCardChoiceBlock,
  type AgentCardPresenter,
  type AgentCardRespondBody,
  type PresentedAgentCardBlock,
} from './agent-card.js'
export {
  BASIC_CATALOG_ID, integrationActionHref, readIntegrationUiCards, type BasicChatSurface, type IntegrationChatResult,
} from './basic-chat-surface.js'
export { CHAT_CATALOG_ID } from './chat-catalog.js'
export { readChatComponents, type ChatComponentName } from './chat-surface-wire.js'
export type { IntegrationUiCard } from './integration-ui-card.js'
