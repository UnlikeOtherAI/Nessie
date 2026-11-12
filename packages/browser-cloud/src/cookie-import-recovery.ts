import type { Prisma, PrismaClient } from '@prisma/client'

export const COOKIE_IMPORT_CLAIM_MS = 120_000
type Database = Pick<PrismaClient, 'browserCookieImport'> | Prisma.TransactionClient

/** Never replay cookies. Without a correlated completion, a claimed upload is uncertain. */
export const reconcileBrowserCookieImports = async (
  prisma: Database,
  input: { now?: Date; limit?: number; where?: Prisma.BrowserCookieImportWhereInput } = {},
): Promise<number> => {
  const now = input.now ?? new Date()
  const expired: Prisma.BrowserCookieImportWhereInput = { OR: [
    { state: 'pending', expiresAt: { lte: now } },
    { state: 'importing', OR: [
      { expiresAt: { lte: now } }, { claimExpiresAt: null }, { claimExpiresAt: { lte: now } },
    ] },
  ] }
  const rows = await prisma.browserCookieImport.findMany({
    where: { AND: [input.where ?? {}, expired] }, select: { id: true, state: true, claimId: true },
    orderBy: { expiresAt: 'asc' }, take: input.limit ?? 20,
  })
  let settled = 0
  for (const row of rows) {
    const unknown = row.state === 'importing'
    const result = await prisma.browserCookieImport.updateMany({
      where: { AND: [{ id: row.id, state: row.state, claimId: row.claimId }, expired] },
      data: { state: unknown ? 'unknown' : 'failed',
        errorCode: unknown ? 'BROWSER_COOKIE_IMPORT_UNKNOWN' : 'BROWSER_COOKIE_IMPORT_FAILED',
        claimId: null, claimExpiresAt: null },
    })
    settled += result.count
  }
  return settled
}
