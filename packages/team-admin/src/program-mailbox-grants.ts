import { Prisma } from '@prisma/client'

/**
 * Remove every connected program's mailbox grant and staged selection on one
 * source, inside the transaction that transfers or disconnects it.
 *
 * The source's generation change already stops those grants
 * (`api/src/services/mcp-agent/mailbox-grants.ts`); deleting them keeps each
 * program's detail truthful and leaves nothing for a later revision to match.
 */
export const deleteProgramMailboxGrants = async (
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  source: { commsConnectionId: string } | { mailboxConnectionId: string },
): Promise<void> => {
  if ('commsConnectionId' in source) {
    const matchJson = JSON.stringify([{ commsConnectionId: source.commsConnectionId }])
    await tx.$executeRaw(Prisma.sql`
      UPDATE agent_access_credentials
      SET mailboxes = COALESCE((
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(mailboxes) elem
        WHERE elem->>'commsConnectionId' IS DISTINCT FROM ${source.commsConnectionId}
      ), '[]'::jsonb)
      WHERE mailboxes <> '[]'::jsonb
        AND mailboxes @> ${matchJson}::jsonb
    `)
    await tx.$executeRaw(Prisma.sql`
      UPDATE agent_authorization_requests
      SET mailboxes = COALESCE((
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(mailboxes) elem
        WHERE elem->>'commsConnectionId' IS DISTINCT FROM ${source.commsConnectionId}
      ), '[]'::jsonb)
      WHERE mailboxes <> '[]'::jsonb
        AND mailboxes @> ${matchJson}::jsonb
    `)
  } else {
    const matchJson = JSON.stringify([{ mailboxConnectionId: source.mailboxConnectionId }])
    await tx.$executeRaw(Prisma.sql`
      UPDATE agent_access_credentials
      SET mailboxes = COALESCE((
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(mailboxes) elem
        WHERE elem->>'mailboxConnectionId' IS DISTINCT FROM ${source.mailboxConnectionId}
      ), '[]'::jsonb)
      WHERE mailboxes <> '[]'::jsonb
        AND mailboxes @> ${matchJson}::jsonb
    `)
    await tx.$executeRaw(Prisma.sql`
      UPDATE agent_authorization_requests
      SET mailboxes = COALESCE((
        SELECT jsonb_agg(elem)
        FROM jsonb_array_elements(mailboxes) elem
        WHERE elem->>'mailboxConnectionId' IS DISTINCT FROM ${source.mailboxConnectionId}
      ), '[]'::jsonb)
      WHERE mailboxes <> '[]'::jsonb
        AND mailboxes @> ${matchJson}::jsonb
    `)
  }
}
