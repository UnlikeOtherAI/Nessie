import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { HistoricalPeopleReadError, UoaRosterRejectedError,
  type HistoricalPeopleDeps } from '@nessie/team-admin'

import { commsAssigneeNames } from '../src/services/comms/assignee-display.js'

const organizationId = randomUUID()
const viewerId = randomUUID()
const assigneeId = randomUUID()
const identity = { organizationId: 'original-org', subject: 'original-viewer',
  teamId: 'original-team', tokenVersion: 4 }
const actor: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: viewerId, roles: ['member'] },
  tenant: { organizationId, teamId: randomUUID(), projectId: randomUUID() },
  actionContext: { requestId: 'clients-assignee-display', uoaIdentity: identity },
}
const row = { organizationId, assignedUserId: assigneeId }
const fake = (local = false): PrismaClient => ({
  organization: { findUnique: async () => ({ externalOrgId: local ? null : identity.organizationId }) },
  user: { findMany: async ({ where, select }: {
    where: { id: { in: string[] } }; select: Record<string, boolean>
  }) => {
    if (!local) assert.deepEqual(Object.keys(select).sort(), ['id', 'uoaSub'])
    assert.equal(Object.hasOwn(where, 'organizationMembers'), false,
      'historical people need no local active membership')
    return where.id.in.map(id => ({ id,
      uoaSub: local ? null : id === viewerId ? identity.subject : 'original-assignee',
      displayName: 'Locally owned name', avatarUrl: null, avatarAttachmentId: null }))
  } },
  productAccountLink: { findUnique: async () => { assert.fail('latest account cannot replace original viewer') } },
}) as unknown as PrismaClient
const canonical = (name: string | null): HistoricalPeopleDeps => ({ readDisplay: async input => {
  assert.deepEqual(input.identity, identity)
  assert.equal(input.externalOrgId, identity.organizationId)
  assert.equal(input.subject, 'original-assignee')
  return { id: input.subject, name, deleted: false }
} })

test('admitted conversation assignees use canonical names and deduplicate retained references', async () => {
  let calls = 0
  const names = await commsAssigneeNames(fake(), actor, [row, row], { readDisplay: async input => {
    calls += 1
    return canonical('Přejmenovaný člověk').readDisplay!(input)
  } })
  assert.deepEqual([...names], [[assigneeId, 'Přejmenovaný člověk']])
  assert.equal(calls, 1)
  assert.deepEqual(row, { organizationId, assignedUserId: assigneeId })
})

test('canonical null, former people and unresolved targets retain the assignee reference', async () => {
  for (const name of [null, 'Former member', 'Deleted member']) {
    const names = await commsAssigneeNames(fake(), actor, [row], canonical(name))
    assert.equal(names.has(assigneeId), true)
    assert.equal(names.get(assigneeId), name)
  }
  const names = await commsAssigneeNames(fake(), actor, [row], { readDisplay: async () => {
    throw new UoaRosterRejectedError('unresolved target', 404)
  } })
  assert.deepEqual([...names], [[assigneeId, null]])
})

test('genuine no-IdP assignee display stays local without external requests', async () => {
  const names = await commsAssigneeNames(fake(true), actor, [row], { readDisplay: async () => {
    assert.fail('local identity is not a UOA lookup')
  } })
  assert.equal(names.get(assigneeId), 'Locally owned name')
})

test('empty or unassigned admitted pages cause no identity I/O', async () => {
  const noQueries = {} as PrismaClient
  assert.equal((await commsAssigneeNames(noQueries, actor, [])).size, 0)
  assert.equal((await commsAssigneeNames(noQueries, actor, [{ ...row, assignedUserId: null }])).size, 0)
})

test('foreign conversation provenance is rejected before any identity query', async () => {
  await assert.rejects(commsAssigneeNames({} as PrismaClient, actor,
    [{ ...row, organizationId: randomUUID() }]),
  (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
})

test('missing or substituted original viewer fails closed without local name fallback', async () => {
  for (const uoaIdentity of [undefined, { ...identity, subject: 'replacement-viewer' },
    { ...identity, organizationId: 'other-org' }]) {
    await assert.rejects(commsAssigneeNames(fake(), {
      ...actor, actionContext: { ...actor.actionContext, uoaIdentity },
    }, [row], canonical('Canonical')),
    (error: unknown) => error instanceof HistoricalPeopleReadError && error.statusCode === 403)
  }
})

test('provider refusal and outage remain explicit and sanitized instead of hiding assigned rows', async () => {
  for (const status of [401, 403, 503] as const) {
    await assert.rejects(commsAssigneeNames(fake(), actor, [row], { readDisplay: async () => {
      throw new UoaRosterRejectedError('sensitive upstream detail', status)
    } }), (error: unknown) => error instanceof HistoricalPeopleReadError
      && error.statusCode === (status === 503 ? 503 : 403) && !error.message.includes('sensitive'))
  }
})
