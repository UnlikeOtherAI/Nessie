import type { Prisma } from '@prisma/client'
import type { CloudBrowserConnectionProbeDeps } from '@nessie/browser-cloud'

/** Existing card fixtures may supply this dependency; provider-key destinations always refuse. */
export type BrowserbaseCardSecretDeps = CloudBrowserConnectionProbeDeps & {
  storeSecret: (tx: Prisma.TransactionClient, apiKey: string) => Promise<string>
}
