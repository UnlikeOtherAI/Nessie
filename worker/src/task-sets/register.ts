import { z } from 'zod'
import type { WorkerCoreSubscriptionDeps } from '../worker-runtime-types.js'
import { executeTaskSet } from './execute.js'

export const registerTaskSetWorker = (deps: WorkerCoreSubscriptionDeps): void => {
  deps.subscribe('task_set.execute', async (job, { signal }) => {
    const { taskSetId } = z.object({ taskSetId: z.string().uuid() }).parse(job.payload)
    await executeTaskSet({
      prisma: deps.prisma, fileService: deps.fileService,
      modelClient: deps.modelClient, ledgerIdentity: deps.ledgerIdentity,
      atRestEncryptionKeyRing: deps.encryptionKeyRing, executorCommandEncryptionSecret: deps.encryptionKeyRing,
      queueProvider: deps.queueProvider, realtimeTransport: deps.realtimeTransport,
      subscriptionSecrets: deps.subscriptionSecrets, searchConfig: { modelClient: deps.modelClient, pool: deps.pool },
    }, taskSetId, signal)
  }, { signal: deps.abortSignal })
}
