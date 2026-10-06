import { AGENT_STORE_PREPARE_TOPIC } from '@nessie/schemas'
import { readUoaOrganizationHostLabel } from '@nessie/team-admin'

import { executeAgentStorePrepareJob } from './control/agent-store-prepare.js'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'

/**
 * The Agent Store's background work: preparing a version — rewriting it,
 * checking it and settling where it stands
 * (docs/plans/2026-10-05-agent-store/03-architecture.md → "The prepare job").
 * Enqueued by the publish services on a draft's creation, an edit, a restart,
 * a change of the listing's words and "Prepare again". The handler gets the
 * job's own signal, so a drain stops it between calls and hands it back.
 */
export const registerWorkerAgentStoreSubscriptions = (
  deps: Pick<WorkerCoreSubscriptionDeps, 'abortSignal' | 'config' | 'ledgerIdentity' | 'prisma' | 'subscribe'>,
): void => {
  const { abortSignal, config, ledgerIdentity, prisma, subscribe } = deps
  subscribe(
    AGENT_STORE_PREPARE_TOPIC,
    async (job, { signal }) => {
      await executeAgentStorePrepareJob(
        {
          ledgerIdentity,
          modelConfig: config.model,
          prisma,
          readOrganizationHostLabel: readUoaOrganizationHostLabel,
          reviewModel: config.agentStore.reviewModel,
        },
        job,
        { signal },
      )
    },
    { signal: abortSignal },
  )
}
