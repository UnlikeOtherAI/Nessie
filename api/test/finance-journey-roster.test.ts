import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { listTeamMembers, withUoaRosterSubjectAssertion } from '@nessie/team-admin'
import { createFinanceHumanAuthority } from './finance-authority.fixture.js'
import { openJourneyRoster } from './fixtures/finance-journey-roster.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('signed Finance journey roster is team-scoped and excludes revoked people', async t => {
  const db = new PrismaClient()
  const target = { externalOrgId: randomUUID(), externalTeamId: randomUUID() }
  const people: Awaited<ReturnType<typeof createFinanceHumanAuthority>>[] = []
  t.after(async () => {
    try { await Promise.all(people.map(person => person.close())) } finally { await db.$disconnect() }
  })
  const createPerson = async (role: 'admin' | 'member') => {
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID() },
      tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID(),
        uoaIdentity: { subject: randomUUID(), organizationId: target.externalOrgId,
          teamId: target.externalTeamId, tokenVersion: 1 } } })
    const person = await createFinanceHumanAuthority(db, actor, [target.externalTeamId])
    person.state.role = role
    person.state.teamRoles[target.externalTeamId] = role
    people.push(person)
    return person
  }
  const operator = await createPerson('admin'), employee = await createPerson('member')
  const roster = openJourneyRoster(operator, employee)
  try {
    const deps = await withUoaRosterSubjectAssertion(target, operator.identity, {
      ...roster.transport, assuranceResolver: operator.resolver,
    })
    const read = (team = target) => listTeamMembers(team, { status: 'ACTIVE', limit: 100 }, deps)
    assert.deepEqual((await read()).items.map(row => [row.uoaSub, row.teamRole]),
      [[operator.identity.subject, 'admin'], [employee.identity.subject, 'member']])
    await assert.rejects(read({ ...target, externalTeamId: randomUUID() }))
    employee.state.active = false
    assert.deepEqual((await read()).items.map(row => row.uoaSub), [operator.identity.subject])
    operator.state.active = false
    await assert.rejects(read())
  } finally { roster.close() }
})
