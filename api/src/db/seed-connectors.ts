import { createPublicConnectorDescriptorSeeder, type WorkerDispatchRuntime } from '@nessie/runtime'

export { DEEPCRM_CATALOG_ID } from '@nessie/config'

/** Machine-only: requires a genuine current native tick after installation is operational. */
export const seedPublicConnectors = (runtime: WorkerDispatchRuntime): Promise<Readonly<{ seeded: 3 }>> =>
  createPublicConnectorDescriptorSeeder(runtime)()
