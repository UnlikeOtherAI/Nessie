import type { PrismaClient, CommsCrmAuthority } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { EncryptionKeyRingInput, ModelClient } from '@nessie/runtime'
import type { CustomerProvider } from '../customer-provider.js'
import type { RemoteSourceFor } from './remote.js'
import type { CustomerImportSourceDeps } from './source.js'

export type CustomerImportDeps = {
  prisma: PrismaClient;
  encryption: EncryptionKeyRingInput;
  source: CustomerImportSourceDeps;
  modelClient: Pick<ModelClient, 'chatJson'> | null;
  /** Reads people out of pasted text; the finish reason tells a cut-off answer from a whole one. */
  textModel?: Pick<ModelClient, 'chatResult'> | null;
  /** Another service's contacts, as the person who asks; absent where no such source is wired. */
  remoteSourceFor?: RemoteSourceFor;
  providerFor: (authority: CommsCrmAuthority, actor: AuthorizedActionContext) => Promise<CustomerProvider>;
  now?: () => Date;
}
export const importNow = (deps: CustomerImportDeps): Date => deps.now?.() ?? new Date()
