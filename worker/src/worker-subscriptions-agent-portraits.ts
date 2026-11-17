import { AGENT_PORTRAIT_DRAW_TOPIC } from '@nessie/schemas'
import { executePortraitDrawJob } from '@nessie/team-admin'

import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'

/**
 * Agent portraits drawn or copied in the background
 * (docs/standards/agent-portraits.md): a team's redraw in its new style, a
 * listing's stock portraits once it is listed, and the operator's one-off
 * redraw of every agent. One job is one portrait, so a drain loses at most
 * the one in hand and its retry redraws only that.
 */
export const registerWorkerAgentPortraitSubscriptions = (
  deps: Pick<WorkerCoreSubscriptionDeps,
    'abortSignal' | 'config' | 'fileService' | 'ledgerIdentity' | 'modelClient' | 'prisma' | 'subscribe'>,
): void => {
  const { abortSignal, config, fileService, ledgerIdentity, modelClient, prisma, subscribe } = deps
  subscribe(
    AGENT_PORTRAIT_DRAW_TOPIC,
    async (job) => {
      await executePortraitDrawJob(
        { files: fileService, ledgerIdentity, modelClient, modelConfig: config.model, prisma },
        job,
      )
    },
    { signal: abortSignal },
  )
}
