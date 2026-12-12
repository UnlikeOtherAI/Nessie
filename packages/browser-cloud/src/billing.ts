import type { UoaSessionIdentity } from '@nessie/schemas'
import type { BrowserbaseSessionReceipt } from './browserbase-receipt.js'

/** Original initiator, independent of the browser's cookie owner or a later card presser. */
export type CloudBrowserPayer = { userId: string; uoaIdentity: UoaSessionIdentity }
export type CloudBrowserBilling = {
  reserve: (input: {
    dispatchId: string
    organizationId: string
    teamId: string
    payer: CloudBrowserPayer
    projectId: string
    maxDurationSeconds: number
    runId: string | null
  }) => Promise<{ reservationId: string; state: string }>
  claim: (dispatchId: string) => Promise<boolean>
  releaseUncreated: (
    dispatchId: string,
    proof: { proof: 'no_provider_dispatch' } | { proof: 'provider_rejected'; provider_http_status: number },
  ) => Promise<void>
  settle: (dispatchId: string, receipt: BrowserbaseSessionReceipt) => Promise<'settled' | 'reconciliation'>
}
