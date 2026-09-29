import { createHash, randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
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
 * SQL, and every caller — intake, backfill, the exact-name pass — reaches it
 * through `contactNameKey`.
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

const BACKFILL_BATCH = 500

type ClaimRow = { id: string; organizationId: string; teamId: string; senderLabel: string | null }

/**
 * The post-migrate pass (identity-model.md §6): fold every backfilled label
 * into `name_key`, then claim a projection for every named identity that has
 * none under the deployment's model. Idempotent — a second run folds and claims
 * nothing new. Claims carry no origin: on a signing deployment their embeds are
 * skipped until a viewer's read claims them again with theirs.
 *
 * `namedTeams` are the teams this run folded names in: the teams whose
 * evidence the one-off evaluation that follows the migration still owes.
 */
export const backfillContactNames = async (
  prisma: PrismaClient,
  input: { embeddingModel: string | null },
): Promise<{ named: number; claimed: number; namedTeams: Array<{ organizationId: string; teamId: string }> }> => {
  let named = 0
  let claimed = 0
  const namedTeams = new Map<string, { organizationId: string; teamId: string }>()
  let afterId: string | undefined
  for (;;) {
    const rows = await prisma.commsContactIdentity.findMany({
      where: { senderLabel: { not: null }, nameKey: null, ...(afterId ? { id: { gt: afterId } } : {}) },
      select: { id: true, organizationId: true, teamId: true, senderLabel: true, senderKey: true },
      orderBy: { id: 'asc' },
      take: BACKFILL_BATCH,
    })
    for (const row of rows) {
      const nameKey = contactNameKey(row.senderLabel, row.senderKey)
      if (!nameKey) continue
      await prisma.commsContactIdentity.update({ where: { id: row.id }, data: { nameKey } })
      named += 1
      namedTeams.set(row.teamId, { organizationId: row.organizationId, teamId: row.teamId })
    }
    afterId = rows.at(-1)?.id
    if (rows.length < BACKFILL_BATCH) break
  }
  afterId = undefined
  for (;;) {
    const rows: ClaimRow[] = await prisma.commsContactIdentity.findMany({
      where: {
        nameKey: { not: null },
        OR: [
          { nameEmbedding: { is: null } },
          ...(input.embeddingModel
            ? [{ nameEmbedding: { is: { embeddingModel: { not: input.embeddingModel } } } }] : []),
        ],
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      select: { id: true, organizationId: true, teamId: true, senderLabel: true },
      orderBy: { id: 'asc' },
      take: BACKFILL_BATCH,
    })
    for (const row of rows) {
      if (!row.senderLabel) continue
      const embeddingModel = input.embeddingModel
      const label = row.senderLabel
      if (await prisma.$transaction((tx) => claimContactNameEmbeddingInTransaction(tx, {
        identityId: row.id, organizationId: row.organizationId, teamId: row.teamId,
        label, embeddingModel,
      }))) claimed += 1
    }
    afterId = rows.at(-1)?.id
    if (rows.length < BACKFILL_BATCH) break
  }
  return { named, claimed, namedTeams: [...namedTeams.values()] }
}
