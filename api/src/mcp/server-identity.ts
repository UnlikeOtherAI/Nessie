/**
 * Who this MCP server says it is — in `initialize`'s `serverInfo` and in its
 * Server Card (`routes/mcp-discovery.ts`, SEP-2127). One definition, because
 * the card is read before a client connects and the discovery rules ask that
 * it never contradict what the server then reports. Bump `version` when the
 * tool surface changes in a way a client would care about, together with the
 * MCP Registry entry
 * (`infrastructure/mcp-listings/mcp-registry/server.json`).
 */
export const NESSIE_MCP_SERVER = {
  description: 'Work in Nessie as yourself: projects and tickets, documents, and your customer inbox.',
  icons: [
    { mimeType: 'image/png', sizes: ['512x512'], src: 'https://nessie.works/nessie-logo.png' },
    { mimeType: 'image/svg+xml', sizes: ['any'], src: 'https://nessie.works/nessie-mark.svg' },
  ],
  name: 'nessie',
  title: 'Nessie',
  version: '1.4.0',
  websiteUrl: 'https://nessie.works/docs/connect',
} as const
