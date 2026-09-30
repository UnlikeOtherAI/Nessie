import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { assertExplicitAdmittedTeamTransaction, disconnectControlPools, disconnectPrismaClient,
  getPrismaClient, TeamScopeError } from '@nessie/db'
import { withTeamAuthority, withoutTeamAuthority, type TeamAdmission } from '@nessie/runtime'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; explicit transaction coverage cannot skip.`)
  return value
}

test('the explicit transaction guard retains its actual original admission and callback lifetime', async (t) => {
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const runtime = new URL(required('DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.match(migration.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  assert.equal(runtime.pathname, migration.pathname)
  assert.ok(migration.username.startsWith(prefix) && runtime.username.startsWith(prefix))
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const db = getPrismaClient({ connectionLimit: 1 })
  t.after(async () => {
    await Promise.all([fixture.$disconnect(), disconnectControlPools(), disconnectPrismaClient()])
  })
  const { issueSessionToken } = await import(new URL('../../../api/src/auth/session.ts', import.meta.url).href)
  const { createSessionTeamAdmission } = await import(
    new URL('../../../api/src/services/session-team-admission.ts', import.meta.url).href)
  const org = await fixture.organization.create({ data: { name: `Original transaction ${randomUUID()}` } })
  const person = await fixture.user.create({ data: {
    email: `${randomUUID()}@original-transaction.invalid`, displayName: 'Explicit local fixture',
  } })
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name, organizationId: org.id } })))
  await fixture.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'owner' } })
  await fixture.teamMember.createMany({ data: teams.map((team) => ({ teamId: team.id, userId: person.id, role: 'member' })) })
  const secret = 'fixture-explicit-original-transaction-session-secret'
  const admit = createSessionTeamAdmission(secret, { uoaConfigured: false })
  const admissions: TeamAdmission[] = []
  for (const team of teams) {
    const sid = randomUUID()
    await fixture.authSession.create({ data: { id: sid, userId: person.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
    const token = issueSessionToken({ org: org.id, proj: randomUUID(), team: team.id, sub: person.id, sg: '0', tv: 0,
      providerId: 'local-fixture', providerType: 'local-bootstrap', roles: ['owner'] }, secret, 300, sid).token
    await fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,
      principal_id,subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
      VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,'local-fixture',$5,now()+interval '1 hour')`,
    sid, person.id, org.id, team.id, createHash('sha256').update(token).digest('hex'))
    admissions.push((await admit(token)).authority)
  }
  const run = async <T>(body: () => Promise<T>): Promise<T> =>
    withTeamAuthority(admissions[0]!, async () => await body())
  await t.test('neither no admission nor an implicit query establishes an explicit effect transaction', async () => {
    assert.throws(assertExplicitAdmittedTeamTransaction, TeamScopeError)
    await run(async () => {
      assert.throws(assertExplicitAdmittedTeamTransaction, TeamScopeError)
      await db.$queryRaw`SELECT 1 AS own_query`
      assert.throws(assertExplicitAdmittedTeamTransaction, TeamScopeError)
    })
  })
  await t.test('the real callback stays pinned across waits and nested callbacks', async () => {
    await run(async () => db.$transaction(async (tx) => {
      assertExplicitAdmittedTeamTransaction()
      await tx.$queryRaw`SELECT 1 AS own_query`
      assertExplicitAdmittedTeamTransaction()
      await db.$transaction(async () => { assertExplicitAdmittedTeamTransaction() })
    }))
  })
  await t.test('a genuinely admitted sibling Team cannot borrow the active original transaction', async () => {
    await run(async () => db.$transaction(async () => {
      await withoutTeamAuthority(async () => withTeamAuthority(admissions[1]!, async () => {
        assert.throws(assertExplicitAdmittedTeamTransaction, TeamScopeError)
      }))
      assertExplicitAdmittedTeamTransaction()
    }))
  })
  await t.test('an escaped callback cannot use the completed private transaction marker', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    let escaped!: Promise<void>
    await run(async () => db.$transaction(async () => {
      assertExplicitAdmittedTeamTransaction()
      escaped = held.then(() => { assertExplicitAdmittedTeamTransaction() })
    }))
    const refused = assert.rejects(escaped, TeamScopeError)
    release()
    await refused
  })
})
