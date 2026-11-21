import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, EmailMediaErrorCode, SharedDocumentView } from '@nessie/schemas'

/**
 * What an email needs from documents shared by link
 * (docs/plans/2026-11-21-rich-email.md). The email pipeline takes this as a
 * dependency and document sharing implements it, so neither imports the
 * other's rules: who may share a document stays with document sharing, and
 * where a send prepares and resolves stays with the email pipeline.
 */

type Db = PrismaClient | Prisma.TransactionClient

/** A document an email may link: its public address and what its card shows. */
export type EmailDocumentTarget = {
  pageId: string
  /** The public address a recipient opens without an account. */
  url: string
  title: string
  viewer: SharedDocumentView['viewer']
  mime: string | null
  /** A decimal string, as `SharedDocumentView.sizeBytes`. */
  sizeBytes: string | null
}

/** What pressing Send would do about one linked document, for one reader. */
export type EmailDocumentShareState = 'shared' | 'willShare' | 'cannotShare' | 'unavailable'

export type EmailDocumentLinks = {
  /** The active links of these pages in this organisation. Reads only; safe inside a transaction. */
  findActive(
    db: Db,
    input: { organizationId: string; pageIds: readonly string[]; teamId?: string | null },
  ): Promise<Map<string, EmailDocumentTarget>>
  /** What Send would do for this person, per page, changing nothing. */
  describe(
    db: Db,
    input: { organizationId: string; teamId: string | null; userId: string; pageIds: readonly string[];
      actorContext?: AuthorizedActionContext },
  ): Promise<Map<string, { title: string; state: EmailDocumentShareState }>>
  /**
   * The page's link, created as this person when they may share it. Only a
   * signed-in person's own press calls this: never an agent, a scheduled job
   * or an MCP client. `actorContext` is the request's own, and the
   * implementation refuses one that is not that person's. Runs outside any
   * transaction.
   */
  ensureForPerson(input: {
    organizationId: string
    teamId: string | null
    userId: string
    pageId: string
    actorContext: AuthorizedActionContext
  }): Promise<{ ok: true; target: EmailDocumentTarget } | { ok: false; code: EmailMediaErrorCode; title?: string }>
}
