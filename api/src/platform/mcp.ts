/**
 * Platform facade for the inbound Nessie MCP server bridge (`api/src/mcp/`).
 *
 * The inbound `/mcp` endpoint is hosted by the `integrations` section while
 * dispatching cross-section MCP tools (tasks, knowledge, comms) through the
 * shared MCP runtime.
 */
export { buildNessieMcpServer } from '../mcp/server.js'
export type { KnowledgeAccess } from '../mcp/tool-context.js'
