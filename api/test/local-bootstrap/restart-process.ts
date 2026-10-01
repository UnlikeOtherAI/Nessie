import { disconnectControlPools } from '@nessie/db'

import { createServerContext } from '../../src/lib/server-context.js'
import { startApiProcessControl } from '../../src/services/api-process-control.js'

// A new native process has its own signer cache and actual registered BOOT.
// Environment changes cannot rotate an already running signer's authority.
const context = createServerContext()
const control = await startApiProcessControl(context)
try {
  process.stdout.write(JSON.stringify({ ready: control.operationalReady,
    phase: await control.localBootstrapControl!.readPhase(),
    setupAvailable: Boolean(await control.localBootstrapControl!.resolveState()),
  }) + '\n')
} finally {
  await control.close()
  await disconnectControlPools()
  await context.disconnectPrismaClient()
}
