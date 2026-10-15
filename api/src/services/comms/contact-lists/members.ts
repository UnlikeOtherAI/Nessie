import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * Puts CRM records into a list. Idempotent: a record already in the list is
 * left as it was, so an import replaying a row, or a person adding somebody
 * twice, changes nothing. Returns how many rows it wrote.
 *
 * This is the one writer of membership. A caller has already decided the
 * person may change this list and may read these records; nothing here checks.
 */
export const addContactListMembers = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { listId: string; authorityId: string; recordIds: string[]; userId: string | null },
): Promise<number> => {
  const recordIds = [...new Set(input.recordIds)]
  if (recordIds.length === 0) return 0
  const written = await prisma.commsContactListMember.createMany({
    data: recordIds.map((providerRecordId) => ({
      listId: input.listId, authorityId: input.authorityId, providerRecordId, addedByUserId: input.userId,
    })),
    skipDuplicates: true,
  })
  return written.count
}

/** One row of an import joins the import's list: the record it made, or the one it found already there. */
export const addImportedContactListMember = (
  prisma: PrismaClient,
  input: { listId: string; authorityId: string; recordId: string; userId: string },
): Promise<number> => addContactListMembers(prisma, {
  listId: input.listId, authorityId: input.authorityId, recordIds: [input.recordId], userId: input.userId,
})
