import { createHash, randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  commsContactNameEmbedJobKey,
  type CommsContactJobOrigin,
} from '@nessie/schemas'

/**
 * Sender names of channel identities (contact-identities/suggestions.md §1.1,
 * §6). The fold below is the only definition of exact name equality: the
 * migration leaves `name_key` NULL rather than spelling it a second time in
 * SQL, and every caller — intake, the exact-name pass — reaches it through
 * `contactNameKey`.
 */

/**
 * NFC, trimmed, every run of Unicode whitespace collapsed to one space, then
 * case-folded locale-independently. `toUpperCase().toLowerCase()` equates
 * "ß" with "ss" and leaves every diacritic in place, so "Žofie" and "Zofie"
 * are not equal here and go to the model instead.
 */
export const foldContactName = (label: string): string =>
  label.normalize('NFC').trim().replace(/\s+/gu, ' ').toUpperCase().toLowerCase()

/**
 * The exact-name key of a sender label, or null when the label names nobody:
 * absent, empty once folded, or the identity's own key (an address that arrived
 * as its own display name).
 */
export const contactNameKey = (
  label: string | null | undefined,
  senderKey: string,
): string | null => {
  if (!label) return null
  const folded = foldContactName(label)
  if (!folded || folded === foldContactName(senderKey)) return null
  return folded
}

/** What a name embedding pins: sha256 of the NFC-normalised label. */
export const contactNameContentHash = (label: string): string =>
  createHash('sha256').update(label.normalize('NFC'), 'utf8').digest('hex')

/**
 * `last_error` on a projection a signing deployment skipped because the claim
 * carried no session identity. Only this skip may be claimed again, by a
 * viewer whose read supplies one.
 */
export const CONTACT_NAME_EMBED_IDENTITY_UNAVAILABLE = 'uoa_identity_unavailable'

export type ContactNameEmbeddingClaim = {
  identityId: string
  organizationId: string
  teamId: string
  label: string
  /**
   * The claimer's embedding model. Null when the claimer has no model client
   * of its own — the worker's sweep-driven sync — and then the worker embeds
   * with its deployment model and pins that model when it writes.
   */
  embeddingModel: string | null
  origin?: CommsContactJobOrigin | undefined
  /**
   * A viewer's read claims again what an earlier claim could not finish: a
   * projection skipped for want of an origin, or one that failed.
   */
  reclaim?: boolean
}

/**
 * Claim one identity's name projection and enqueue its embed job in the
 * caller's transaction, as `claimMessageEmbeddingInTransaction` does for a
 * message. A changed label or model forms a new claim; an unchanged pending or
 * indexed projection claims nothing.
 */
export const claimContactNameEmbeddingInTransaction = async (
  tx: Prisma.TransactionClient,
  input: ContactNameEmbeddingClaim,
): Promise<boolean> => {
  const contentHash = contactNameContentHash(input.label)
  const reclaim = input.reclaim
    ? Prisma.sql`
       OR comms_contact_name_embeddings.status = 'failed'
       OR (comms_contact_name_embeddings.status = 'skipped'
           AND comms_contact_name_embeddings.last_error = ${CONTACT_NAME_EMBED_IDENTITY_UNAVAILABLE})`
    : Prisma.empty
  const claimed = await tx.$executeRaw(Prisma.sql`
    INSERT INTO comms_contact_name_embeddings (
      id, identity_id, content_hash, embedding_model, status, created_at, updated_at
    )
    VALUES (
      ${randomUUID()}::uuid, ${input.identityId}::uuid, ${contentHash},
      ${input.embeddingModel}::text, 'pending', now(), now()
    )
    ON CONFLICT (identity_id) DO UPDATE SET
      content_hash = EXCLUDED.content_hash,
      embedding = NULL,
      embedding_model = EXCLUDED.embedding_model,
      dims = NULL,
      status = 'pending',
      last_error = NULL,
      updated_at = now()
    WHERE comms_contact_name_embeddings.content_hash IS DISTINCT FROM EXCLUDED.content_hash
       OR comms_contact_name_embeddings.embedding_model IS DISTINCT FROM EXCLUDED.embedding_model
       ${reclaim}
  `)
  if (Number(claimed) === 0) return false
  return enqueueQueueJob(tx, {
    topic: COMMS_CONTACT_NAME_EMBED_TOPIC,
    idempotencyKey: commsContactNameEmbedJobKey({
      identityId: input.identityId,
      contentHash,
      embeddingModel: input.embeddingModel,
      originUserId: input.origin?.userId,
    }),
    payload: {
      organizationId: input.organizationId,
      teamId: input.teamId,
      identityId: input.identityId,
      contentHash,
      ...(input.embeddingModel ? { embeddingModel: input.embeddingModel } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
    },
  })
}
