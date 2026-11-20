import { AGENT_PORTRAIT_DRAW_TOPIC, AgentPortraitCardDrawJobPayloadSchema } from '@nessie/schemas'
import { executePortraitDrawJob } from '@nessie/team-admin'

import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'
import { drawConfirmedPortrait } from './control/agent-portrait-card.js'

/**
 * Agent portraits drawn or copied in the background
 * (docs/standards/agent-portraits.md): a team's redraw in its new style, a
 * listing's stock portraits once it is listed, and the operator's one-off
 * redraw of every agent. One job is one portrait, so a drain loses at most
 * the one in hand and its retry redraws only that.
 */
export const registerWorkerAgentPortraitSubscriptions = (
  deps: Pick<WorkerCoreSubscriptionDeps,
    'abortSignal' | 'config' | 'fileService' | 'ledgerIdentity' | 'prisma' | 'subscribe'
    | 'humanAuthorityAdmission' | 'uoaAssuranceResolver' | 'realtimeTransport'>,
): void => {
  const { abortSignal, config, fileService, ledgerIdentity, prisma, subscribe } = deps
  subscribe(
    AGENT_PORTRAIT_DRAW_TOPIC,
    async (job) => {
      const portraitCard = AgentPortraitCardDrawJobPayloadSchema.safeParse(job.payload)
      if (portraitCard.success) return drawConfirmedPortrait(deps, portraitCard.data.billing, portraitCard.data.target)
      await executePortraitDrawJob(
        { files: fileService, ledgerIdentity, modelConfig: config.model, prisma },
        job,
      )
    },
    { signal: abortSignal },
  )
}
