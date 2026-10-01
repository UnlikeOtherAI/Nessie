import { randomUUID } from 'node:crypto'

import { loadConfig } from '@nessie/config'
import { disconnectControlPools } from '@nessie/db'
import { createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime,
  loadUoaDelegatedIdentitySettings } from '@nessie/runtime'

import { seedPublicConnectors } from './seed-connectors.js'

/** A real native BOOT and original tick; this CLI has no catalogue client or migration authority. */
const main = async (): Promise<void> => {
  if (process.argv.length !== 2) throw new Error('The fixed connector seed takes no arguments.')
  const config = loadConfig({ argv: [] })
  const authority = createWorkerTeamAuthorityRuntime({ settings: loadUoaDelegatedIdentitySettings(process.env),
    uoaConfigured: config.auth.providers.some((provider) => provider.enabled && provider.type !== 'local-bootstrap') })
  let runtime: Awaited<ReturnType<typeof createWorkerDispatchRuntime>> | undefined
  try {
    const original = await createWorkerDispatchRuntime({ workerInstanceId: randomUUID(),
      authorizeClaim: authority.authorizeClaim })
    runtime = original
    let completed = false
    await original.runControlTick('core_code_descriptor_seed', async () => {
      await seedPublicConnectors(original)
      completed = true
    })
    if (!completed) throw new Error('The original connector installation tick was unavailable.')
    process.stdout.write('Installed the three compiled public connector descriptors.\n')
  } finally {
    try { await runtime?.close() }
    finally { await disconnectControlPools() }
  }
}

main().catch(() => {
  process.stderr.write('The original public connector installation was refused.\n')
  process.exitCode = 1
})
