import type { AuthorizedActionContext } from '@nessie/schemas'
import { ledgerAgentModelCatalogRequestHeaders, type AgentModelTierSources } from '@nessie/team-admin'

import type { LedgerIdentityService } from '@nessie/runtime'
import type { NessieConfig } from '@nessie/config'

export type ModelTierSourceDeps = {
  config: Pick<NessieConfig, 'model'>
  ledgerIdentity: LedgerIdentityService | null
}

/**
 * Where the levels a team's agents are offered are read from, for one person:
 * the live catalogue signed with their provenance, as the catalogue routes
 * sign it. Every path that puts a new agent on a level a package asks for
 * (a store hire, a ready-made sub-agent, the MCP tools) reads it from here.
 */
export const agentModelTierSourcesFor = (
  deps: ModelTierSourceDeps,
  actorContext: AuthorizedActionContext,
) => ({
  config: deps.config.model,
  ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
  requestHeaders: () => ledgerAgentModelCatalogRequestHeaders({ actorContext, ledgerIdentity: deps.ledgerIdentity }),
} satisfies AgentModelTierSources)
