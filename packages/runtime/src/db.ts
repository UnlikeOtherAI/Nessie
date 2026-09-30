import { createScopedPgPool } from '@nessie/db'
import type { ClientConfig, Pool, PoolConfig } from 'pg'

export const createPgPool = (
  connectionConfig: string | ClientConfig,
  options: Pick<PoolConfig, 'max' | 'min'> = {},
): Pool => createScopedPgPool(connectionConfig, options)
