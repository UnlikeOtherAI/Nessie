import { captureNodeFault } from '@nessie/error-reporting/node'
import { Pool, type ClientConfig, type PoolConfig } from 'pg'

export const createPgPool = (
  connectionConfig: string | ClientConfig,
  options: Pick<PoolConfig, 'max' | 'min'> = {},
): Pool => {
  const pool = new Pool(
    typeof connectionConfig === 'string'
      ? { connectionString: connectionConfig, ...options }
      : { ...connectionConfig, ...options },
  )
  // Prevent unhandled 'error' crash when Postgres terminates an idle connection
  pool.on('error', (err) => {
    captureNodeFault(err, { component: 'runtime', phase: 'postgres_pool', faultCode: 'idle_client_error' })
    console.error('[pg-pool] idle client error — pool will reconnect:', err.message)
  })
  return pool
}
