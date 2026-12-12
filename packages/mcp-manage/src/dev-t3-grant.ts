import type { McpToolDescriptor } from '@nessie/mcp-client'

/** Fixed owned catalogue id. Display names and customer addresses are editable. */
export const DEV_T3_CATALOG_ID = '18a49f30-470a-41df-987a-130bfaa63842'

/** Accounts grants this local capability. No upstream descriptor is an agent tool. */
export const DEV_T3_GRANT: McpToolDescriptor = {
  name: 'nessie_ticket_thread_access',
  title: 'Work on linked ticket threads',
  description: 'Use this T3 Code environment for ticket work through Nessie.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
}

export const isDevThreadGrant = (metadata: unknown): boolean =>
  metadata !== null && typeof metadata === 'object' && 'devThreadGrant' in metadata && metadata.devThreadGrant === true
