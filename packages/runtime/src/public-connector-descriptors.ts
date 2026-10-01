import { loadConfig, PUBLIC_CONNECTOR_MANIFEST_DIGEST, PUBLIC_CONNECTOR_MANIFEST_VERSION } from '@nessie/config'
import { getDescriptors, TeamScopeError } from '@nessie/db'
import { z } from 'zod'

import { assertGenuineControlRuntime, runOriginalControlTickAction } from './worker-control-purpose.js'
import type { WorkerDispatchRuntime } from './worker-dispatch-contract.js'

const result = z.object({ seeded: z.literal(3) }).strict()

/** The original deployment runtime installs only the compiled public connector manifest. */
export const createPublicConnectorDescriptorSeeder = (
  runtime: WorkerDispatchRuntime,
): (() => Promise<Readonly<{ seeded: 3 }>>) => {
  assertGenuineControlRuntime(runtime)
  return Object.freeze(async () => {
    const endpoint = loadConfig({ argv: [] }).integrations.deepCrmMcpUrl
    const seeded = await runOriginalControlTickAction(runtime, 'core_code_descriptor_seed', async (cap, proof) => {
      const value = await getDescriptors().installPublicConnectorDescriptors(cap, { ...proof,
        purpose: 'native_public_connector_descriptors', manifestVersion: PUBLIC_CONNECTOR_MANIFEST_VERSION,
        manifestDigest: PUBLIC_CONNECTOR_MANIFEST_DIGEST, deepCrmMcpUrl: endpoint })
      if (loadConfig({ argv: [] }).integrations.deepCrmMcpUrl !== endpoint) throw new TeamScopeError()
      return Object.freeze(result.parse(value))
    })
    if (loadConfig({ argv: [] }).integrations.deepCrmMcpUrl !== endpoint) throw new TeamScopeError()
    return seeded
  })
}
