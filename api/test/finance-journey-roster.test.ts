import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { listTeamMembers, withUoaRosterSubjectAssertion, type UoaRosterDeps } from '@nessie/team-admin'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { openJourneyRoster } from './fixtures/finance-journey-roster.js'

type Human = Awaited<ReturnType<typeof createFinanceHumanAuthority>>
describe('signed Finance journey roster', { skip: !process.env.DATABASE_URL }, () => {
  const db = new PrismaClient(), people: Human[] = []
  const target = { externalOrgId: randomUUID(), externalTeamId: randomUUID() }
  let operator: Human, employee: Human, roster: ReturnType<typeof openJourneyRoster>, deps: UoaRosterDeps
  const createPerson = async (role: 'admin' | 'member') => {
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID() },
      tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID(),
        uoaIdentity: { subject: randomUUID(), organizationId: target.externalOrgId,
          teamId: target.externalTeamId, tokenVersion: 1 } } })
    const person = await createFinanceHumanAuthority(db, actor, [target.externalTeamId])
    person.state.teamRoles[target.externalTeamId] = role
    people.push(person)
    return person
  }
  before(async () => {
    operator = await createPerson('admin')
    employee = await createPerson('member')
    roster = openJourneyRoster(operator, employee)
    deps = await withUoaRosterSubjectAssertion(target, operator.identity, {
      ...roster.transport, assuranceResolver: operator.resolver,
    })
  })
  after(async () => {
    roster?.close()
    try { await Promise.all(people.map(person => person.close())) } finally { await db.$disconnect() }
  })
  const read = (team = target) => listTeamMembers(team, { status: 'ACTIVE', limit: 100 }, deps)
  it('reads the selected team administrator and member', async () => {
    assert.deepEqual((await read()).items.map(row => [row.uoaSub, row.orgRole, row.teamRole]),
      [[operator.identity.subject, 'member', 'admin'], [employee.identity.subject, 'member', 'member']])
  })
  it('refuses the same signed person on a foreign team', async () => {
    await assert.rejects(read({ ...target, externalTeamId: randomUUID() }))
  })
  it('excludes a revoked member and refuses a revoked caller', async () => {
    employee.state.active = false
    try {
      assert.deepEqual((await read()).items.map(row => row.uoaSub), [operator.identity.subject])
      operator.state.active = false
      await assert.rejects(read())
    } finally { employee.state.active = true; operator.state.active = true }
  })
})
