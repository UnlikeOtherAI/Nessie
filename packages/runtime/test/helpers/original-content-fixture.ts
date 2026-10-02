import type { PrismaClient } from '@prisma/client'
import {
  createScopedPgPool,
  requireAdmittedTeamScope,
  withScopedPgTransaction,
  type ScopedPgClient,
} from '@nessie/db'

import {
  bindHarnessPoolToSession,
  bindHarnessPrismaToSession,
} from '../../../../api/test/original-session-content-fixture.js'
import { originalContentSuiteFixture } from '../../../../api/test/original-content-suite-fixture.js'

const originalForSuite = originalContentSuiteFixture()

/** Reuse one genuine issuer per test file while keeping each content pool scoped. */
export const createRuntimeOriginalContentFixture = () => {
  const original = originalForSuite()
  const pool = createScopedPgPool(process.env.DATABASE_URL!, { max: 2 })
  const run = <T>(body: () => Promise<T>) => original.run(body)
  const runSession = <T>(session: typeof original.session, body: () => Promise<T>) =>
    original.runSession(session, body)
  const withConnection = <T>(body: (client: ScopedPgClient) => Promise<T>) => run(() =>
    withScopedPgTransaction(pool, requireAdmittedTeamScope(), body))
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
    close: () => pool.end(),
  }
}
