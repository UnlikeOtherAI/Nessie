import type { AgentAccessScope } from '@prisma/client'

export const CHATGPT_MCP_PATH = '/mcp/chatgpt'
export const CHATGPT_MCP_SCOPES: readonly AgentAccessScope[] = [
  'boards_read', 'boards_write', 'documents_read', 'documents_write', 'clients_read', 'clients_write',
  'coding_sessions_read',
]

/** Legacy root/team credentials store an origin (and a separate team id). The
 * dedicated audience stores its whole URI in that same column, so legacy
 * verifiers also refuse it on their root and team endpoints. */
export function mcpAudience(resource: string): string {
  const url = new URL(resource)
  return url.pathname === CHATGPT_MCP_PATH ? url.origin + CHATGPT_MCP_PATH : url.origin
}

export function matchesMcpAudience(bound: string | null, requested: string): boolean {
  return bound ? bound === requested : !requested.endsWith(CHATGPT_MCP_PATH)
}

/** Normalize the root and team resource indicators across configured aliases. */
export function mcpResourceTeam(resource: string): string | null {
  const match = /^\/mcp\/teams\/([A-Za-z0-9._~-]{1,256})$/.exec(new URL(resource).pathname)
  return match?.[1] ?? null
}

export function isThisResource(resource: string, origins: readonly string[]) {
  try {
    const url = new URL(resource)
    if (url.username || url.password || url.hash || url.search || !origins.includes(url.origin)) return false
    if (url.pathname === CHATGPT_MCP_PATH) return resource === url.origin + CHATGPT_MCP_PATH
    return ['', '/mcp'].includes(url.pathname.replace(/\/+$/, '')) || mcpResourceTeam(resource) !== null
  } catch {
    return false
  }
}
