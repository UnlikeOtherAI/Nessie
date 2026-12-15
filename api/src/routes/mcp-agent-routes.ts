import type { FastifyInstance } from 'fastify'

import { registerMcpT3LaunchGrantRoutes } from './mcp-agent-t3-launch-grants.js'
import { registerMcpTeamAccessRoutes } from './mcp-agent-team-access.js'
import { registerMcpAgentAuthRoutes } from './mcp-agent-auth.js'
import { registerMcpAgentConsentRoutes } from './mcp-agent-consent.js'
import { registerMcpAgentMailboxRoutes } from './mcp-agent-mailboxes.js'
import { registerMcpAgentOAuthRoutes } from './mcp-agent-oauth.js'
import type { RouteDeps } from './types.js'

/**
 * How a program becomes a paired agent and what its owner grants it: the
 * device grant, the OAuth authorization server, the consent decision both
 * reach, and the mailboxes a program with mail access may read
 * (docs/standards/paired-agents.md). Registered together because they are one
 * pairing flow; the MCP endpoint and discovery stay separate.
 */
export const registerMcpAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerMcpTeamAccessRoutes(app, deps)
  registerMcpAgentAuthRoutes(app, deps)
  registerMcpAgentOAuthRoutes(app, deps)
  registerMcpAgentConsentRoutes(app, deps)
  registerMcpAgentMailboxRoutes(app, deps)
  registerMcpT3LaunchGrantRoutes(app, deps)
}
