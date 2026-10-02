import { mock } from 'node:test'
import type { Pool, PoolClient } from 'pg'

type QueryClient = PoolClient

/**
 * Unit tests that assert memory SQL use a fake Pool and do not exercise the
 * native transaction guard. Native pool admission and RLS are covered by the
 * protected PostgreSQL suites.
 */
export const installFakeMemoryTransaction = () => mock.module(
  new URL('../../src/transaction.js', import.meta.url).href,
  {
    exports: {
      withTransaction: async <T>(pool: Pool, run: (client: QueryClient) => Promise<T>): Promise<T> => {
        const client = await pool.connect()
        await client.query('BEGIN')
        try {
          const result = await run(client)
          await client.query('COMMIT')
          return result
        } catch (error) {
          await client.query('ROLLBACK')
          throw error
        } finally {
          client.release()
        }
      },
    },
  } as unknown as Parameters<typeof mock.module>[1],
)
