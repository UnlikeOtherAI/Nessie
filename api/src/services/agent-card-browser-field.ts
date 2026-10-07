/**
 * The `browser_field` secret destination: a password typed on a secure-entry
 * card, for the worker to enter into one password field on the origin the card
 * named (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md →
 * "Secure entry into a page").
 *
 * Only `browser_secret_request` writes such a card — `card_post` refuses the
 * destination — so the agent browser and origin here were read by the worker
 * from the page, never supplied by a model. The press seals the value into a
 * `browser_secret_fills` row inside its own transaction and keeps only safe
 * facts on the card: the fill id and the origin. The value itself is opened
 * again only by the worker's fill and its scrub.
 */

import type { Prisma, PrismaClient } from '@prisma/client'
import { SECURE_ENTRY_TTL_MS, sealSecureEntry } from '@nessie/browser-cloud'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

export type BrowserFieldPlacement = {
  agentBrowserId: string
  key: string
  origin: string
  /** Held only until the press transaction seals it. */
  value: string
}

/** What the press records on the card for this destination: never the value, its length or a prefix. */
export type BrowserFieldOutcome = { fillId: string; kind: 'browser_field'; origin: string }

export class BrowserFieldPlacementError extends Error {
  readonly code = 'CARD_SECRET_REFUSED'
  readonly httpStatus = 409
  constructor(message: string) {
    super(message)
    this.name = 'BrowserFieldPlacementError'
  }
}

/**
 * Checked while the card is still open: the browser the card was asked from
 * must still be this organisation's live store. A reset browser has no page to
 * enter the value into, so the person learns that now rather than after the
 * agent fails.
 */
export const resolveBrowserFieldPlacement = async (
  prisma: Pick<PrismaClient, 'agentBrowser'>,
  input: {
    destination: { agentBrowserId: string; origin: string }
    key: string
    organizationId: string
    value: string
  },
): Promise<BrowserFieldPlacement> => {
  const store = await prisma.agentBrowser.findFirst({
    where: { id: input.destination.agentBrowserId, organizationId: input.organizationId, status: 'active' },
    select: { id: true },
  })
  if (!store) {
    throw new BrowserFieldPlacementError(
      'The browser this password was asked for has been reset, so there is no page to enter it into. '
        + 'Ask the agent to open the page and ask again.',
    )
  }
  return {
    agentBrowserId: store.id,
    key: input.key,
    origin: input.destination.origin,
    value: input.value,
  }
}

/** Seal each value into its row, inside the press transaction, and return the safe facts. */
export const storeBrowserFieldSecrets = async (
  tx: Prisma.TransactionClient,
  input: {
    card: { agentId: string; id: string }
    encryptionKeyRing: EncryptionKeyRingInput
    organizationId: string
    placements: BrowserFieldPlacement[]
    userId: string
    now?: Date
  },
): Promise<Record<string, BrowserFieldOutcome>> => {
  const now = input.now ?? new Date()
  const outcomes: Record<string, BrowserFieldOutcome> = {}
  for (const placement of input.placements) {
    const sealed = sealSecureEntry(input.encryptionKeyRing, placement.value)
    const row = await tx.browserSecretFill.create({
      data: {
        agentBrowserId: placement.agentBrowserId,
        agentId: input.card.agentId,
        cardId: input.card.id,
        expiresAt: new Date(now.getTime() + SECURE_ENTRY_TTL_MS),
        keyVersion: sealed.keyVersion,
        organizationId: input.organizationId,
        origin: placement.origin,
        requestedByUserId: input.userId,
        sealedValue: sealed.sealedValue,
      },
      select: { id: true },
    })
    outcomes[placement.key] = { fillId: row.id, kind: 'browser_field', origin: placement.origin }
  }
  return outcomes
}
