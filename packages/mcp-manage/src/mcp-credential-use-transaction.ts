import type { Prisma } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, type OriginalMcpCredentialUseProjection } from '@nessie/runtime'

/** Uses the occupied scoped connection; never opens another content-pool read. */
export const assertMcpCredentialUseInTransaction = async (
  tx: Prisma.TransactionClient, use: OriginalMcpCredentialUseProjection,
): Promise<void> => {
  await freshTeamAuthority()
  const rows = await tx.$queryRaw<Array<{ active: boolean }>>`
    SELECT security.assert_original_mcp_credential_use(${use.useReceiptId}::uuid) AS active
  `
  if (rows.length !== 1 || rows[0]!.active !== true) throw new TeamScopeError()
  await freshTeamAuthority()
}
