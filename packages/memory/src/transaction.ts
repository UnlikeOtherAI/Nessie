import { captureNodeFault } from '@nessie/error-reporting/node'
import type { Pool, PoolClient } from 'pg'

export const withTransaction = async <T>(
  pool: Pool | PoolClient,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> => {
  // A consolidation capture joins the filing transaction, including its
  // duplicate provenance, audit and supersession writes.
  if ('release' in pool) return run(pool)
  const client = await pool.connect()
  let connectionError: Error | undefined
  const onError = (error: Error): void => {
    connectionError ??= error
    captureNodeFault(error, { component: 'memory', phase: 'transaction', faultCode: 'client_connection_lost' })
  }
  client.on?.('error', onError)
  try {
    await client.query('BEGIN')
    const result = await run(client)
    if (connectionError) throw connectionError
    await client.query('COMMIT')
    return result
  } catch (error) {
    if (!connectionError) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        connectionError = rollbackError instanceof Error ? rollbackError : new Error('Rollback failed')
        captureNodeFault(rollbackError, { component: 'memory', phase: 'transaction', faultCode: 'rollback_failed' })
      }
    }
    throw error
  } finally {
    try {
      client.release(connectionError)
    } finally {
      client.removeListener?.('error', onError)
    }
  }
}
