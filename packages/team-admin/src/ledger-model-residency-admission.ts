import type { PrismaClient } from '@prisma/client'
import { isHostAllowedForResidency } from '@nessie/schemas'

import type { AgentModelTierSources } from './agent-model-tier-admission.js'
import {
  assertLedgerAgentModelSelection,
  LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES,
  LedgerAgentModelCatalogError,
} from './ledger-agent-model-catalog.js'
import { resolveModelResidency } from './model-residency.js'

/**
 * A named organisation-paid model used outside any agent — an operator's
 * tool-group evaluation trial — must be live in Ledger's catalogue and hosted
 * where the team's residency admits. An agent never names one; it chooses a
 * tier (`assertAgentModelSelection`).
 */
export const assertLedgerModelAdmittedForTeam = async (
  prisma: Pick<PrismaClient, 'scopedSetting'>,
  input: AgentModelTierSources & { model: string; organizationId: string; provider: string; teamId: string | null },
): Promise<void> => {
  await assertLedgerAgentModelSelection({
    config: input.config,
    ...(input.ledgerPublicUrl ? { ledgerPublicUrl: input.ledgerPublicUrl } : {}),
    model: input.model,
    provider: input.provider,
    ...(input.requestHeaders ? { requestHeaders: input.requestHeaders } : {}),
  })
  const residency = await resolveModelResidency(prisma, { organizationId: input.organizationId, teamId: input.teamId })
  if (!isHostAllowedForResidency(residency, input.provider)) {
    throw new LedgerAgentModelCatalogError(
      LEDGER_AGENT_MODEL_CATALOG_ERROR_CODES.MODEL_NOT_AVAILABLE,
      'That model is hosted outside where this team’s models may run.',
    )
  }
}
