import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { isAgentAccessibleToActor } from '../src/agent-access.js'
import { assertAgentFieldAuthority, resolveAgentEditAuthority } from '../src/agent-edit-authority.js'
import { liveTeamAdmissionFixtureForSource } from './helpers/live-team-admission-fixture.js'

const productRow = (organizationId: string) => ({ id: randomUUID(), organizationId,
  ownerUserId: randomUUID(), systemManaged: false, visibility: 'team', todosEnabled: false })
const noDirectory = () => ({ organizationMember: new Proxy({}, { get: () => {
  throw new Error('Local membership mirrors must never authorize a serving read.')
} }), agent: { count: async () => 0 } }) as never

test('local and UOA owners/admins have equal powers through their fresh original source', async () => {
  for (const uoa of [false, true]) {
    const f = await liveTeamAdmissionFixtureForSource(uoa)
    await f.run(async () => {
      for (const role of ['owner', 'admin']) {
        f.setRole(role)
        const result = await assertAgentFieldAuthority(noDirectory(), f.actor,
          productRow(f.row.organizationId), { todosEnabled: true })
        assert.equal(result.canEdit, true)
        assert.equal(result.isOrgAdmin, true)
      }
      f.setRole('member')
      await assert.rejects(assertAgentFieldAuthority(noDirectory(), f.actor,
        { ...productRow(f.row.organizationId), ownerUserId: f.actor.userId }, { todosEnabled: true }),
      { code: 'AGENT_TODOS_OWNER_REQUIRED' })
      assert.equal(f.original.organizationRole, 'owner', 'The retained frame is not a current role claim.')
    })
  }
})

test('a retained original session cannot borrow owner powers after demotion or a newer selection', async () => {
  const f = await liveTeamAdmissionFixtureForSource()
  await f.run(async () => {
    f.setRole('member')
    const denied = await resolveAgentEditAuthority(noDirectory(), f.actor, productRow(f.row.organizationId))
    assert.equal(denied.canEdit, false)
    assert.equal(denied.isOrgAdmin, false)
    f.switchTeam()
    assert.equal((await resolveAgentEditAuthority(noDirectory(), f.actor,
      productRow(f.row.organizationId))).canEdit, false)
  })
})

test('an organisation owner cannot edit another human’s private agent', async () => {
  const f = await liveTeamAdmissionFixtureForSource(true)
  await f.run(async () => {
    const result = await resolveAgentEditAuthority(noDirectory(), f.actor,
      { ...productRow(f.row.organizationId), visibility: 'private' })
    assert.equal(result.canEdit, false)
    assert.equal(result.refusal?.code, 'AGENT_EDIT_PRIVATE_OWNER_ONLY')
  })
})

test('ambient administrator roles and plain cached entitlement objects grant nothing', async () => {
  const f = await liveTeamAdmissionFixtureForSource()
  let queries = 0
  const db = { agent: { count: async () => { queries += 1; return 1 } } } as never
  const forged = { kind: 'local', organizationId: f.row.organizationId, teamId: f.row.teamId,
    organizationRole: 'owner', userId: f.actor.userId }
  assert.equal(await Reflect.apply(isAgentAccessibleToActor, undefined,
    [db, f.context, randomUUID(), forged]), false)
  assert.equal((await Reflect.apply(resolveAgentEditAuthority, undefined,
    [db, f.actor, productRow(f.row.organizationId), forged])).canEdit, false)
  assert.equal(queries, 0)
})

test('demotion while an administrative agent query is pending requires ordinary channel reach', async () => {
  const f = await liveTeamAdmissionFixtureForSource()
  let reads = 0
  const db = { agent: { count: async () => {
    reads += 1
    if (reads === 1) { f.setRole('member'); return 1 }
    return 0
  } } } as never
  assert.equal(await f.run(() => isAgentAccessibleToActor(db, f.context as never, randomUUID())), false)
  assert.equal(reads, 2)
})
