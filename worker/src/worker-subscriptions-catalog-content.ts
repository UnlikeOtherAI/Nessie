import {
  createLedgerDecisionClient, isLedgerEndpoint, recordInferenceUsage,
} from '@nessie/runtime'
import { CATALOG_CONTENT_REVIEW_TOPIC } from '@nessie/schemas'
import { executeCatalogContentReview } from './control/catalog-content-review.js'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'

export const registerWorkerCatalogContentSubscriptions = (
  deps: Pick<WorkerCoreSubscriptionDeps, 'abortSignal' | 'config' | 'ledgerIdentity' | 'prisma' | 'subscribe'>,
  createClient: typeof createLedgerDecisionClient = createLedgerDecisionClient,
): void => {
  const { config, ledgerIdentity, prisma } = deps
  const client = ledgerIdentity && config.model.baseUrl && config.model.apiKey && isLedgerEndpoint(config.model.baseUrl)
    ? createClient({ baseUrl: config.model.baseUrl, apiKey: config.model.apiKey,
        requestHeaders: (attribution) => ledgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true }),
        recordUsage: (invocations, attribution) => recordInferenceUsage(prisma, { attribution, invocations }),
      }) : undefined
  deps.subscribe(CATALOG_CONTENT_REVIEW_TOPIC,
    (job, { signal }) => executeCatalogContentReview({ prisma, client }, job, signal),
    { signal: deps.abortSignal, concurrency: 1 })
}
