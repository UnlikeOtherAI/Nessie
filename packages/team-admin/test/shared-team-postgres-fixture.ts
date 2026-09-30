import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'
import { createAuthControlAdmitter, disconnectControlPools, disconnectPrismaClient, getAuthControl,
  getPrismaClient, type AuthControlAdmission } from '@nessie/db'
import { createTeamSessionAdmitter, freshTeamAuthority, withTeamAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; shared Team PostgreSQL proofs cannot skip.`)
  return value
}

type TeamIndex = 0 | 1
type PersonIndex = 0 | 1 | 2

/** Offline setup owns its rows; every domain operation uses the restricted login and original AUTH source. */
export const createSharedTeamFixture = async () => {
  const contentUrl = required('DATABASE_URL')
  const migrationUrl = required('MIGRATION_DATABASE_URL')
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.match(new URL(contentUrl).pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  assert.equal(new URL(contentUrl).pathname, new URL(migrationUrl).pathname)
  for (const name of ['AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
    'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
    assert.equal(new URL(required(name)).pathname, new URL(contentUrl).pathname)
  }
  for (const name of ['NESSIE_SCOPE_AUDIENCE', 'NESSIE_SCOPE_SIGNING_KEY_ID', 'NESSIE_SCOPE_SIGNING_KEY_FILE']) {
    required(name)
  }
  assert.ok(new URL(contentUrl).username.startsWith(prefix) && new URL(migrationUrl).username.startsWith(prefix))
  const fixture = new PrismaClient({ datasources: { db: { url: migrationUrl } }, log: [] })
  const offline = new Client(migrationUrl)
  await offline.connect()
  assert.equal((await offline.query('SELECT security.local_identity_enabled() AS enabled')).rows[0]?.enabled, true,
    'The dedicated fixture must already have deliberate local directory mode; a test never changes the install mode.')
  const organization = { id: randomUUID(), name: `Shared Team proof ${randomUUID()}` }
  const teams = ['A', 'B'].map((name) => ({
    id: randomUUID(), organizationId: organization.id, name: `Proof Team ${name}`,
  }))
  const people = ['Administrator', 'Peer', 'Other Team Only'].map((displayName) => ({
    id: randomUUID(), displayName, email: `${randomUUID()}@local-proof.invalid`,
  }))
  const sessionIds: string[] = []
  const seeds = new Map<string, AuthControlAdmission>()
  const auth = getAuthControl()
  const makeSession = async (teamIndex: TeamIndex, personIndex: PersonIndex) => {
    const sid = randomUUID()
    sessionIds.push(sid)
    const team = teams[teamIndex]!
    const person = people[personIndex]!
    await fixture.authSession.create({ data: { id: sid, userId: person.id,
      selectedOrganizationId: organization.id, selectedTeamId: team.id } })
    await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
      subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
      VALUES($1,0,$2,0,$3,$4,'local',$5,now()+interval '1 hour')`,
    [sid, person.id, organization.id, team.id, 'd'.repeat(64)])
    seeds.set(sid, { kind: 'session_probe', issuerId: 'nessie.session.v1',
      principalId: person.id, subjectVersion: '0', organizationId: organization.id, teamId: team.id,
      authorityRef: sid, authorityFence: '0', externalOrganizationId: null, externalTeamId: null,
      uoaSubject: null, uoaTokenVersion: null, uoaOrganizationRole: null,
      evidenceDigest: 'd'.repeat(64), expiresAt: Date.now() + 30 * 60_000 })
    return sid
  }
  const probes = createAuthControlAdmitter({ verify: async (proof) => {
    assert.equal(typeof proof, 'string')
    const seed = seeds.get(proof as string)
    assert.ok(seed, 'Only an owned original fixture session is a trusted source.')
    return { ...seed, expiresAt: Date.now() + 25_000 }
  } })
  const issuer = createTeamSessionAdmitter<string>({ uoaConfigured: false,
    resolveAuthority: async (sid) => auth.inspectSession(await probes.admit(sid), { sessionId: sid }) })
  const sessions = new Map<string, string>()
  const sessionFor = (team: TeamIndex, person: PersonIndex) => {
    const sid = sessions.get(`${team}:${person}`)
    assert.ok(sid, 'This person has no fixture membership/session in that Team.')
    return sid
  }
  const run = async <T>(team: TeamIndex, person: PersonIndex, body: () => Promise<T>): Promise<T> =>
    withTeamAuthority(await issuer.authorize(sessionFor(team, person)), async () => await body())
  const runSession = async <T>(sid: string, body: () => Promise<T>): Promise<T> =>
    withTeamAuthority(await issuer.authorize(sid), async () => await body())
  const actor = (person: PersonIndex = 0): AuthorizedActionContext => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: people[person]!.id, roles: ['owner'] },
    tenant: { organizationId: organization.id },
    actionContext: { requestId: randomUUID() },
  })
  const db = getPrismaClient({ connectionLimit: 1, log: [] })
  const close = async () => {
    await disconnectPrismaClient()
    await disconnectControlPools()
    await offline.query('DELETE FROM security.source_authority_grants WHERE organization_id=$1', [organization.id])
    await offline.query('DELETE FROM security.session_authority_bindings WHERE organization_id=$1', [organization.id])
    await fixture.authSession.deleteMany({ where: { id: { in: sessionIds } } })
    // Delete only this fixture's known content before its real Team anchors.
    await fixture.mcpOAuthState.deleteMany({ where: { organizationId: organization.id } })
    await fixture.mcpServerInstance.deleteMany({ where: { organizationId: organization.id } })
    await fixture.mcpOAuthClient.deleteMany({ where: { organizationId: organization.id } })
    await fixture.mcpOAuthSecret.deleteMany({ where: { organizationId: organization.id } })
    await fixture.mcpCatalogEntry.deleteMany({ where: { organizationId: organization.id } })
    await fixture.agent.deleteMany({ where: { organizationId: organization.id } })
    await fixture.project.deleteMany({ where: { organizationId: organization.id } })
    await fixture.teamMember.deleteMany({ where: { teamId: { in: teams.map((team) => team.id) } } })
    await fixture.team.deleteMany({ where: { id: { in: teams.map((team) => team.id) } } })
    await fixture.organization.deleteMany({ where: { id: organization.id } })
    await fixture.user.deleteMany({ where: { id: { in: people.map((person) => person.id) } } })
    await Promise.all([fixture.$disconnect(), offline.end()])
  }
  try {
    await fixture.organization.create({ data: organization })
    for (const team of teams) await fixture.team.create({ data: team })
    for (const person of people) await fixture.user.create({ data: person })
    for (const [index, person] of people.entries()) {
      await fixture.organizationMember.create({ data: { organizationId: organization.id,
        userId: person.id, role: index === 0 ? 'admin' : 'member' } })
      for (const teamIndex of index === 2 ? [1] as const : [0, 1] as const) {
        await fixture.teamMember.create({ data: { teamId: teams[teamIndex]!.id, userId: person.id } })
        sessions.set(`${teamIndex}:${index}`, await makeSession(teamIndex, index as PersonIndex))
      }
    }
    await run(0, 0, async () => {
      assert.equal((await freshTeamAuthority()).scope.teamId, teams[0]!.id)
    })
    return { organization, teams, people, fixture, offline, db, run, runSession,
      actor, sessionFor, makeSession, close }
  } catch (error) { await close(); throw error }
}

export const withSharedTeamFixture = async (
  body: (fixture: Awaited<ReturnType<typeof createSharedTeamFixture>>) => Promise<void>,
): Promise<void> => {
  const fixture = await createSharedTeamFixture()
  try { await body(fixture) } finally { await fixture.close() }
}
