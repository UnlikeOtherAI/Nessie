import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  TeamScopeError, withRefreshedTeamScope, type TeamScopeAdmission,
} from '@nessie/db'
import { bindPrismaToWorkerClaims } from '../../src/authority/claim-prisma.js'
import { withWorkerClaim } from '../../src/authority/claim-context.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} must be provided; restricted PostgreSQL worker coverage cannot skip`)
  return value
}

test('worker facade renews original admission and never observes a sibling Team on actual PostgreSQL', async () => {
  const runtimeUrl = required('DATABASE_URL')
  const migrationUrl = required('MIGRATION_DATABASE_URL')
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.match(new URL(runtimeUrl).pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  assert.equal(new URL(runtimeUrl).pathname, new URL(migrationUrl).pathname)
  assert.ok(new URL(runtimeUrl).username.startsWith(prefix))
  assert.ok(new URL(migrationUrl).username.startsWith(prefix))
  // Fixture construction alone uses the migrator, in the authorized private database.
  // Serving operations below use the shared facade and restricted runtime role.
  const fixture = new PrismaClient({ datasources: { db: { url: migrationUrl } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Worker isolation ${randomUUID()}` } })
  const user = await fixture.user.create({ data: { email: `${randomUUID()}@isolation.invalid`, displayName: 'Local worker fixture' } })
  const [a, b] = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { organizationId: org.id, name } })))
  assert.ok(a && b)
  const session = await fixture.authSession.create({ data: {
    id: randomUUID(), userId: user.id, selectedOrganizationId: org.id, selectedTeamId: a.id,
  } })
  const [pa, pb] = await Promise.all([a, b].map((team) => fixture.project.create({ data: {
    organizationId: org.id, teamId: team.id, isolationState: 'active', name: `Worker ${team.name}`,
  } })))
  assert.ok(pa && pb)
  let checks = 0
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.equal(proof, session.id)
    checks += 1
    return { organizationId: org.id, teamId: a.id, principalKind: 'user', principalId: user.id,
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0',
      externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
  } })
  const original = await admitter.admit(session.id)
  const db = bindPrismaToWorkerClaims(getPrismaClient({ connectionLimit: 1, log: [] }))
  try {
    await withWorkerClaim({ runWithFreshClaimAuthority: (body) => withRefreshedTeamScope(original, () => body()) }, async () => {
      assert.deepEqual(await db.project.findMany({ where: { organizationId: org.id }, select: { id: true } }), [{ id: pa.id }])
      assert.equal(await db.project.findUnique({ where: { id: pb.id } }), null)
      const beforeTransaction = checks
      await db.$transaction(async (tx) => {
        assert.equal((await tx.project.findUnique({ where: { id: pa.id } }))?.id, pa.id)
        assert.equal(await tx.project.findUnique({ where: { id: pb.id } }), null)
      })
      assert.equal(checks, beforeTransaction + 1, 'A callback transaction admits once and uses its pinned client')
      await fixture.authSession.update({ where: { id: session.id }, data: { selectedTeamId: b.id, scopeGeneration: 1 } })
      await assert.rejects(db.project.update({ where: { id: pa.id }, data: { name: 'Forbidden revoked write' } }))
      assert.equal((await fixture.project.findUnique({ where: { id: pa.id } }))?.name, 'Worker A')
    })
    assert.throws(() => db.project.findMany(), TeamScopeError)
  } finally {
    await disconnectPrismaClient()
    await fixture.organization.delete({ where: { id: org.id } })
    await fixture.user.delete({ where: { id: user.id } })
    await fixture.$disconnect()
  }
})
