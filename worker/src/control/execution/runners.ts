import type { WorkerDispatchRuntime } from '../../sweeps/runtime.js'
import { probeProvider } from './providers.js'

/** Only coarse deployment capability is reported; the broker owns runner boot identity. */
export const registerExecutionRunners = async (runtime: WorkerDispatchRuntime): Promise<void> => {
  for (const provider of ['docker', 'gcloud'] as const) {
    const probe = await probeProvider(provider)
    await runtime.registerOwnRunner({ provider, available: probe.available, modes: probe.capabilities })
  }
}
