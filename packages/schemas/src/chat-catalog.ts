export const BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'
export const CHAT_CATALOG_ID = 'nessie.works:chat/v1'
export const AGENT_CARD_CATALOG_ID = 'nessie.works:agentCard/v1'
export const chatCatalogPaths = {
  chat: '/api/v1/agents/agent-cards/catalog',
  agentCard: '/api/v1/agents/agent-cards/catalog/presenter',
} as const

export const catalogDiscovery = {
  [CHAT_CATALOG_ID]: chatCatalogPaths.chat,
  [AGENT_CARD_CATALOG_ID]: chatCatalogPaths.agentCard,
  [BASIC_CATALOG_ID]: BASIC_CATALOG_ID,
} as const

export function catalogDefinitions(components: Record<string, unknown>) {
  return {
    anyComponent: {
      oneOf: Object.keys(components).map(name => ({ $ref: '#/components/' + name })),
      discriminator: { propertyName: 'component' },
    },
    anyFunction: false,
  }
}
