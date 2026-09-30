import { getAuthControl } from '@nessie/db'
import { z } from 'zod'

import { runOriginalControlTickAction } from './worker-control-purpose.js'
import type { WorkerDispatchRuntime } from './worker-dispatch-contract.js'

const retired = z.object({ retired: z.literal(true) }).strict()

/** No family, cutoff, credential or subject can be supplied by a caller. */
export const retireExpiredRefreshFamilies = (runtime: WorkerDispatchRuntime): Promise<void> =>
  runOriginalControlTickAction(runtime, 'expired_refresh_retirement', async (cap, proof) => {
    retired.parse(await getAuthControl().retireExpiredAuthState(cap, { ...proof, purpose: 'expired_refresh_retirement' }))
  })
