import type { PrismaClient, CommsCrmAuthority } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { EncryptionKeyRingInput, ModelClient } from '@nessie/runtime'
import type { CustomerProvider } from '../customer-provider.js'
import type { CustomerImportSourceDeps } from './source.js'

export type CustomerImportDeps = {
  prisma: PrismaClient;
  encryption: EncryptionKeyRingInput;
  source: CustomerImportSourceDeps;
  modelClient: Pick<ModelClient, 'chatJson'> | null;
  providerFor: (authority: CommsCrmAuthority, actor: AuthorizedActionContext) => Promise<CustomerProvider>;
  now?: () => Date;
}
export const importNow = (deps: CustomerImportDeps): Date => deps.now?.() ?? new Date()
