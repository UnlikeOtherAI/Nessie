import type { PrismaClient } from '@prisma/client'
import { Pool, type PoolClient } from 'pg'

import {
  bindHarnessPoolToSession,
  bindHarnessPrismaToSession,
  createOriginalContentSessionFixture,
} from '../../../../api/test/original-session-content-fixture.js'

/** One genuine issuer and fixed original Team session for Runtime PostgreSQL tests. */
export const createRuntimeOriginalContentFixture = async () => {
  const original = await createOriginalContentSessionFixture()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const run = <T>(body: () => Promise<T>) => original.run(body)
  const runSession = <T>(session: typeof original.session, body: () => Promise<T>) =>
    original.runSession(session, body)
  const withConnection = <T>(body: (client: PoolClient) => Promise<T>) => run(async () => {
    const client = await pool.connect()
    try { return await body(client) } finally { client.release() }
  })
  const contentPrisma: PrismaClient = original.prisma
  return {
    organizationId: original.session.claims.org,
    projectId: original.session.claims.proj,
    teamId: original.session.claims.team,
    personId: original.session.claims.sub,
    externalIdentity: original.session.claims.uoaIdentity,
    session: original.session,
    login: original.login,
    run,
    runSession,
    contentPrisma,
    prisma: bindHarnessPrismaToSession(contentPrisma, run),
    pool: bindHarnessPoolToSession(pool, run),
    withConnection,
    close: async () => {
      try { await pool.end() } finally { await original.close() }
    },
  }
}
