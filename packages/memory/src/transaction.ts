import { requireAdmittedTeamScope, withScopedPgTransaction, type ScopedPgClient } from '@nessie/db'
import type { Pool } from 'pg'

export const withTransaction = async <T>(
  pool: Pool,
  run: (client: ScopedPgClient) => Promise<T>,
): Promise<T> => {
  return withScopedPgTransaction(pool, requireAdmittedTeamScope(), run)
}
