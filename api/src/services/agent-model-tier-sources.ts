import type { AuthorizedActionContext } from '@nessie/schemas'
import { ledgerAgentModelCatalogRequestHeaders, type AgentModelTierSources } from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'

/**
 * Where the levels a team's agents are offered are read from, for one person:
 * the live catalogue signed with their provenance, as the catalogue routes
 * sign it. Every path that puts a new agent on a level a package asks for
 * (a store hire, a ready-made sub-agent, the MCP tools) reads it from here.
 */
export const agentModelTierSourcesFor = (
  deps: Pick<RouteDeps, 'config' | 'ledgerIdentity'>,
  actorContext: AuthorizedActionContext,
): AgentModelTierSources => ({
  config: deps.config.model,
  ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
  requestHeaders: () => ledgerAgentModelCatalogRequestHeaders({ actorContext, ledgerIdentity: deps.ledgerIdentity }),
})
