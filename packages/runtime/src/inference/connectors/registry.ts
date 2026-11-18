import type {
  ConnectorRegistry,
  ModelProviderConfig,
  ModelProviderName,
  ProviderConnector,
} from '../types.js'
import { rejectServerCodex } from './codex.js'
import { createGrokConnector } from './grok.js'
import { createKimiConnector } from './kimi.js'
import { createLedgerClaudeConnector } from './ledger-claude.js'
import { createLedgerOpenAiConnector, usesLedgerMessages, usesLedgerResponses } from './ledger-openai.js'
import { createOpenAiLikeConnector } from './openai.js'

export const createConnectorRegistry = (): ConnectorRegistry => {
  const factories = new Map<
    ModelProviderName,
    (config: ModelProviderConfig) => ProviderConnector
  >([
    ['grok-subscription', createGrokConnector],
    ['kimi', createKimiConnector],
    ['deepseek', (config) => createOpenAiLikeConnector('deepseek', {
      ...config,
      baseUrl: config.baseUrl ?? 'https://api.deepseek.com/v1',
    })],
    ['openai', (config) => usesLedgerResponses(config)
      ? createLedgerOpenAiConnector(config)
      : createOpenAiLikeConnector('openai', config)],
    [
      // A Ledger service with no runtime provider of its own: a region-locked
      // OpenAI service speaks Responses and an Anthropic one Messages, as their
      // base vendors do (`ledgerAgentEndpoint`); every other speaks chat.
      'openai-compatible',
      (config) => usesLedgerMessages(config)
        ? createLedgerClaudeConnector(config)
        : usesLedgerResponses(config)
          ? createLedgerOpenAiConnector(config)
          : createOpenAiLikeConnector('openai-compatible', config),
    ],
  ])

  return {
    getConfigured(config: ModelProviderConfig): ProviderConnector {
      if (config.provider === 'codex-subscription') rejectServerCodex()
      const factory = factories.get(config.provider)
      if (!factory) {
        throw new Error(`No provider connector is registered for ${config.provider}`)
      }

      return factory(config)
    },

    listRegistered() {
      return Array.from(factories.keys())
    },

    register(
      provider: ModelProviderName,
      factory,
    ): void {
      factories.set(provider, factory)
    },
  }
}
