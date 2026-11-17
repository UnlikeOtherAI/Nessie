import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext, TeamMemberRecord, UserRecord } from '@nessie/schemas'
import { registerUserRoutes } from '../src/routes/users.js'
import { createShellDirectoryOperations } from '../src/routes/shell-directory.js'
import type { ShellReads } from '../src/routes/shell.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { ShellReadContext } from '../src/routes/shell-operation.js'
import type { UoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

const uuid = (n: number) => '11111111-1111-4111-8111-' + String(n).padStart(12, '0')
const [org, team, viewer, colleague, shared, privateRoom] = [
  uuid(1), uuid(2), uuid(3), uuid(4), uuid(5), uuid(6),
] as const
const at = new Date('2026-11-17T00:00:00Z')
const identity = { organizationId: 'synthetic-org', teamId: 'synthetic-team', subject: 'viewer',
  tokenVersion: 1 }
const actor = { actor: { actorType: 'user', actorId: viewer, roles: ['owner'] },
  tenant: { organizationId: org, teamId: team }, actionContext: { uoaIdentity: identity },
} as AuthorizedActionContext

const fixture = (mode: 'display' | 'current', local = false) => {
  const calls = { display: 0, current: 0 }
  const members = ['viewer', 'colleague'].map(subject => ({ uoaSub: subject, displayName: subject,
    email: subject + '@example.test', orgRole: 'owner', status: 'ACTIVE', avatarImageUrl: null,
  })) as TeamMemberRecord[]
  const directory: UoaIdentityDirectory = { invalidateOrganization: () => undefined,
    list: async () => {
      calls.display += 1
      assert.equal(mode, 'display', 'addressing must never use the display cache')
      return members
    },
    listCurrent: async () => {
      calls.current += 1
      assert.equal(mode, 'current', 'the shell display member must never load the current recipient roster')
      return members
    },
  }
  const rows = [viewer, colleague].map((id, index) => {
    const member = members[index]
    assert.ok(member)
    return { id, uoaSub: local ? null : member.uoaSub,
    channelMembers: (index ? [shared, privateRoom] : [shared]).map(channelId => ({ channelId })),
    statuses: [], createdAt: at, updatedAt: at, displayName: member.displayName,
    email: member.email, organizationMembers: [{ role: 'owner', deactivatedAt: null as Date | null }],
    }
  })
  if (local) {
    const peer = rows[1]
    assert.ok(peer)
    rows.push({ ...peer, id: uuid(8), uoaSub: null,
      organizationMembers: [{ role: 'owner', deactivatedAt: at }] })
  }
  const deps = { prisma: {
    organization: { findUnique: async () => ({ externalOrgId: local ? null : identity.organizationId }) },
    team: { findFirst: async () => ({ externalTeamId: identity.teamId }) },
    teamMember: { findMany: async () => rows.map(row => ({ userId: row.id })) },
    user: { findMany: async () => rows, upsert: async () => ({ id: viewer, uoaSub: 'viewer' }) },
  }, uoaIdentityDirectory: directory, requireActorContext: () => actor, requireUserActor: () => true,
    MEMBERSHIP_ROLES: ['owner', 'admin', 'member'],
  } as unknown as RouteDeps
  const read = { actor, input: {}, uoaReadScope: undefined, requestId: 'synthetic-read',
    log: { error: () => undefined },
  } as unknown as ShellReadContext
  return { calls, deps, read }
}

test('the composite people member uses only the display reader and strips admin-only fields/channel reach', async () => {
  const { calls, deps, read } = fixture('display')
  const operations = createShellDirectoryOperations(deps, {} as ShellReads, read)
  const people = await operations.people()
  assert.equal(calls.display, 1)
  assert.equal(calls.current, 0)
  assert.deepEqual(people.find(person => person.id === colleague)?.channelIds, [shared])
  assert.ok(people.every(person => !Object.hasOwn(person, 'deactivatedAt')))
})

test('the composite display view strips management fields on an unbound install too', async () => {
  const { deps, read } = fixture('display', true)
  const people = await createShellDirectoryOperations(deps, {} as ShellReads, read).people()
  assert.ok(people.every(person => !Object.hasOwn(person, 'deactivatedAt')))
  assert.deepEqual(people.map(person => person.id), [viewer, colleague])
  assert.deepEqual(people.find(person => person.id === colleague)?.channelIds, [shared])
})

test('the single users route uses only current reads and never reuses a completed roster', async () => {
  const { calls, deps } = fixture('current')
  const app = Fastify()
  registerUserRoutes(app, deps)
  try {
    for (let request = 0; request < 2; request += 1) {
      const result = await app.inject({ method: 'GET', url: '/api/users' })
      assert.equal(result.statusCode, 200, result.body)
      const people = result.json<{ data: UserRecord[] }>().data
      assert.deepEqual(people.find(person => person.id === colleague)?.channelIds, [shared, privateRoom])
    }
    assert.deepEqual(calls, { display: 0, current: 2 })
  } finally { await app.close() }
})
