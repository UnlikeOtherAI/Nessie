import type { PrismaClient } from '@prisma/client'

import type { TransactionQuery } from './transaction-scope-proof.js'

export const assertDatabaseServingQuery = async (query: TransactionQuery): Promise<void> => {
  const roles = await query('SELECT security.check_serving_role($1) AS safe', ['nessie_runtime'])
  if (!(roles[0] as { safe?: boolean } | undefined)?.safe) {
    throw new Error('Serving database credentials have unsafe or mixed role privileges.')
  }
  const catalogue = await query('SELECT security.check_runtime_catalogue() AS safe')
  if (!(catalogue[0] as { safe?: boolean } | undefined)?.safe) {
    throw new Error('The protected database catalogue does not match the installed registry.')
  }
}

export const assertDatabaseServingRole = async (client: PrismaClient): Promise<void> => {
  await assertDatabaseServingQuery((sql, values) => client.$queryRawUnsafe<unknown[]>(sql, ...(values ?? [])))
}
