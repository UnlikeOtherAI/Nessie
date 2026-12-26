import type { PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { OUTREACH_SEND_TOPIC, OutreachSendJobSchema } from '@nessie/schemas'
import { newsletterOrigins } from '@nessie/team-admin'
import type { CustomerSecretResolver } from '@nessie/team-admin'
import type { DeepCrmHumanConnection } from '@nessie/mcp-manage'

import type { WorkerIntegrationSubscriptionDeps } from '../../worker-runtime-types.js'
import { createOutreachChannelSend } from './channel-send.js'
import { OUTREACH_SWEEP_INTERVAL_MS } from './pacing.js'
import { sendOutreachBatch } from './send-batch.js'
import { sweepOutreachBatches } from './sweep.js'
import { createOutreachConsentReader } from './consent.js'

/**
 * A batch's jobs (docs/standards/outreach.md → "Delivery"). The topic holds
 * one job at a time in each worker, and a batch's pace is its own minute key,
 * not how many workers there are.
 */
export const registerOutreachSendSubscription = (
  deps: Pick<WorkerIntegrationSubscriptionDeps,
    'abortSignal' | 'config' | 'encryptionKeyRing' | 'fileService' | 'humanAuthorityAdmission' | 'prisma'
    | 'subscribe' | 'uoaAssuranceResolver'>
    & Partial<Pick<WorkerIntegrationSubscriptionDeps, 'personDisplays'>> & {
      deepCrm: DeepCrmHumanConnection; secretResolver: CustomerSecretResolver
    },
): void => {
  const secret = deps.config.auth.secret ?? null
  const readConsent = createOutreachConsentReader(deps)
  const send = createOutreachChannelSend({ assuranceResolver: deps.uoaAssuranceResolver,
    encryptionSecret: deps.encryptionKeyRing, files: deps.fileService, prisma: deps.prisma,
    personDisplays: deps.personDisplays,
    // A marketing email's footer and one-click unsubscribe name the API's and admin's public addresses, and
    // the token in them is signed with the secret the public route verifies with.
    ...(secret ? { publicLinks: () => ({ origins: newsletterOrigins(deps.config), secret }) } : {}),
    threadTokenSecret: secret })
  deps.subscribe(OUTREACH_SEND_TOPIC, async (job, context) => {
    await sendOutreachBatch({ humanAuthorityAdmission: deps.humanAuthorityAdmission,
      prisma: deps.prisma, readConsent, send },
      OutreachSendJobSchema.parse(job.payload), context)
  }, { signal: deps.abortSignal })
}

/** Every worker ticks; the sweep lock lets one pass at a time do the work. */
export const startOutreachSweep = (deps: {
  abortSignal: AbortSignal
  humanAuthorityAdmission?: HumanAuthorityAdmission
  pool: SweepLockPool
  prisma: PrismaClient
}): { stop: () => void } => {
  let running = false
  const timer = setInterval(() => {
    if (deps.abortSignal.aborted || running) return
    running = true
    void withSweepLock(deps.pool, 'outreach-sweep', () => sweepOutreachBatches(deps))
      .catch((error: unknown) => console.error('[worker.outreach] sweep failed', error))
      .finally(() => { running = false })
  }, OUTREACH_SWEEP_INTERVAL_MS)
  timer.unref()
  return { stop: () => clearInterval(timer) }
}
