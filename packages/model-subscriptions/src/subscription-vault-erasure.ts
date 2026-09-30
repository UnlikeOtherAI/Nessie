import { createWorkerMechanicalServices, type WorkerDispatchRuntime } from '@nessie/runtime'

import type { SubscriptionSecretStore } from './secret-store.js'

/** One captured address per original mechanical receipt; callers select no owner, name or target. */
export const createSubscriptionVaultEraser = (
  runtime: WorkerDispatchRuntime, store: SubscriptionSecretStore | null,
): (() => Promise<void>) => {
  const mechanical = createWorkerMechanicalServices(runtime)
  return async () => {
    if (!store) return
    const handle = await mechanical.readVaultTombstoneErasure()
    if (!handle) return
    try {
      await store.remove(handle.vaultSecretName)
    } catch {
      // Completion revalidates the exact receipt and name after the provider
      // await. Neither outcome closes an unproved external writer's journal.
      await mechanical.completeVaultTombstoneErasure('deferred')
      return
    }
    await mechanical.completeVaultTombstoneErasure('deleted')
  }
}
