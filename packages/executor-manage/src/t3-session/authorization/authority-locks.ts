import { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { T3CredentialDb } from './credential-store.js'

/** Custody revocation takes these rows before retiring downstream grants. */
export const lockT3HumanAuthorityRows = async (
  tx: T3CredentialDb, actors: readonly AuthorizedActionContext[],
): Promise<void> => {
  const ids = new Set<string>()
  for (const actor of actors) {
    for (const identity of [actor.actionContext.uoaIdentity, actor.actionContext.authorizerOrigin?.uoaIdentity]) {
      if (identity?.assuranceCredentialId) ids.add(identity.assuranceCredentialId)
    }
  }
  for (const id of [...ids].sort()) await tx.$queryRaw(Prisma.sql`
    SELECT id FROM uoa_assurance_credentials WHERE id = ${id}::uuid FOR SHARE
  `)
}
