import { filingForKind } from '@nessie/memory'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { seedAgentStoreMemories as seedAgentStoreMemoriesWith } from '@nessie/team-admin'

import type { RouteDeps } from '../routes/types.js'

/**
 * The store's one post-install step, wired to the API's thought writer. The
 * seeding itself lives in `@nessie/team-admin` so the worker's
 * `agent_store_hire` runs exactly the same step after a hire.
 */
export const seedAgentStoreMemories = (
  deps: Pick<RouteDeps, 'prisma' | 'thoughtService' | 'messageMemoryCaptureConfig'>,
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<void> => {
  const { thoughtService } = deps
  const model = deps.messageMemoryCaptureConfig?.modelClient
  return seedAgentStoreMemoriesWith(deps.prisma, {
    capture: thoughtService
      ? ({ kind, ...thought }) => thoughtService.capture({ ...filingForKind(kind), ...thought })
      : null,
    embedMany: model ? (texts, usage) => model.embedMany(texts, { usage }) : null,
  }, actor, agentId)
}
