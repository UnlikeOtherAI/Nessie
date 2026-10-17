import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { LiveTeamPersonWithName } from '@nessie/team-admin'

import { UserRecordSchema } from '../src/contracts/users-presence.js'
import { registerUserDirectoryRoute } from '../src/routes/users-directory.js'
import {
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
} from '../src/services/uoa-org-roster.js'

const organizationId = '11111111-1111-4111-8111-111111111111'
const projectId = '22222222-2222-4222-8222-222222222222'
const teamId = '33333333-3333-4333-8333-333333333333'
const userId = '44444444-4444-4444-8444-444444444444'
const channelId = '55555555-5555-4555-8555-555555555555'
const externalOrgId = 'org_acme'
const timestamp = new Date('2026-09-10T12:00:00.000Z')

const identity = {
  organizationId: externalOrgId,
  subject: 'uoa-owner',
  teamId: 'team_design',
  tokenVersion: 7,
}

const member: LiveTeamPersonWithName = {
  displayName: 'Live Person',
  email: 'live@example.test',
  orgRole: 'member',
  teamRole: 'member',
  userId,
}

const boundUser = (uoaSub: string | null = 'uoa-user') => ({
  channelMembers: [{ channelId }],
  createdAt: timestamp,
  id: userId,
  statuses: [],
  uoaSub,
  updatedAt: timestamp,
})

const unboundUser = {
  avatarAttachmentId: null,
  avatarUrl: null,
  channelMembers: [{ channelId }],
  createdAt: timestamp,
  displayName: 'Local Person',
  email: 'local@example.test',
  id: userId,
  organizationMembers: [{ deactivatedAt: null, role: 'owner' }],
  statuses: [],
  updatedAt: timestamp,
}

type DirectoryFixtureUser = {
  avatarAttachmentId?: string | null
  avatarUrl?: string | null
  channelMembers: { channelId: string }[]
  createdAt: Date
  displayName?: string | null
  email?: string | null
  id: string
  organizationMembers?: { deactivatedAt: Date | null; role: string }[]
  statuses?: unknown[]
  updatedAt: Date
}

type AppOptions = {
  people?: () => Promise<LiveTeamPersonWithName[]>
  externalId?: string | null
  hasIdentity?: boolean
  owner?: boolean
  users?: DirectoryFixtureUser[]
}

const makeApp = async (options: AppOptions = {}) => {
  let rosterCalls = 0
  let userReads = 0
  const actorContext: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: userId, roles: options.owner === false ? ['member'] : ['owner'] },
    tenant: { organizationId, projectId, teamId },
    actionContext: {
      requestId: 'req-users-route',
      ...(options.hasIdentity === false ? {} : { uoaIdentity: identity }),
    },
  }
  const toRecord = (source: DirectoryFixtureUser, person?: LiveTeamPersonWithName) =>
    UserRecordSchema.parse({
      activeStatus: null,
      channelIds: source.channelMembers.map(({ channelId }) => channelId),
      createdAt: source.createdAt.toISOString(),
      ...(source.displayName !== undefined ? { displayName: source.displayName } : {}),
      ...(source.email !== undefined ? { email: source.email } : {}),
      ...(source.organizationMembers?.[0]?.deactivatedAt
        ? { deactivatedAt: source.organizationMembers[0].deactivatedAt.toISOString() }
        : {}),
      id: source.id,
      ...(person ? {
        displayName: person.displayName,
        email: person.email,
        role: person.orgRole,
      } : { role: source.organizationMembers?.[0]?.role ?? 'member' }),
      updatedAt: source.updatedAt.toISOString(),
    })
  const readPeople = async () => {
    rosterCalls += 1
    const people = options.people ? await options.people() : [member]
    if (people.length === 0) return []
    userReads += 1
    const users = options.users ?? [boundUser()]
    const byId = new Map(users.map((source) => [source.id, source]))
    return people.flatMap((person) => {
      const source = byId.get(person.userId) ?? {
        channelMembers: [{ channelId }],
        createdAt: timestamp,
        id: person.userId,
        updatedAt: timestamp,
      }
      return [toRecord(source, person)]
    })
  }
  const readLocalUsers = async () => {
    userReads += 1
    return (options.users ?? [unboundUser]).map((source) => toRecord(source))
  }
  const app = Fastify({ logger: false })
  registerUserDirectoryRoute(app, {
    requireActorContext: () => actorContext,
    isUoaBound: async () => options.externalId !== null,
    readBoundUsers: readPeople,
    readLocalUsers,
  })
  await app.ready()
  return {
    app,
    calls: () => ({ roster: rosterCalls, users: userReads }),
  }
}

test('bound owner receives only UOA-authorized identities with product extensions', async () => {
  const fixture = await makeApp()
  const response = await fixture.app.inject({ method: 'GET', url: '/api/users' })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(fixture.calls(), { roster: 1, users: 1 })
  assert.deepEqual(response.json().data, [{
    activeStatus: null,
    channelIds: [channelId],
    createdAt: timestamp.toISOString(),
    displayName: member.displayName,
    email: member.email,
    id: userId,
    role: member.orgRole,
    updatedAt: timestamp.toISOString(),
  }])
  await fixture.app.close()
})

// A plain member must be able to find the people they can message. The viewer
// shares `channelId` with the other person; `privateChannelId` is a channel
// only the other person is in, so it must not reach the viewer.
const otherUserId = '66666666-6666-4666-8666-666666666666'
const privateChannelId = '77777777-7777-4777-8777-777777777777'
const viewerMember: LiveTeamPersonWithName = {
  displayName: 'Viewer Member',
  email: 'viewer@example.test',
  orgRole: 'member',
  teamRole: 'member',
  userId,
}
const ownerMember: LiveTeamPersonWithName = {
  displayName: 'Org Owner',
  email: 'owner@example.test',
  orgRole: 'owner',
  teamRole: 'owner',
  userId: otherUserId,
}

test('bound member receives the directory view of every colleague', async () => {
  const fixture = await makeApp({
    people: async () => [viewerMember, ownerMember],
    owner: false,
    users: [
      { ...boundUser('uoa-viewer'), channelMembers: [{ channelId }] },
      {
        ...boundUser('uoa-owner'),
        channelMembers: [{ channelId }, { channelId: privateChannelId }],
        id: otherUserId,
      },
    ],
  })
  const response = await fixture.app.inject({ method: 'GET', url: '/api/users' })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(fixture.calls(), { roster: 1, users: 1 })
  const owner = response.json().data.find((user: { id: string }) => user.id === otherUserId)
  assert.deepEqual(owner, {
    activeStatus: null,
    channelIds: [channelId],
    createdAt: timestamp.toISOString(),
    displayName: ownerMember.displayName,
    email: ownerMember.email,
    id: otherUserId,
    role: ownerMember.orgRole,
    updatedAt: timestamp.toISOString(),
  })
  await fixture.app.close()
})

test('unbound member gets active colleagues without management fields', async () => {
  const fixture = await makeApp({
    externalId: null,
    owner: false,
    users: [
      { ...unboundUser, organizationMembers: [{ deactivatedAt: null, role: 'member' }] },
      {
        ...unboundUser,
        channelMembers: [{ channelId }, { channelId: privateChannelId }],
        displayName: 'Local Owner',
        email: 'local-owner@example.test',
        id: otherUserId,
      },
      {
        ...unboundUser,
        displayName: 'Gone Person',
        email: 'gone@example.test',
        id: '88888888-8888-4888-8888-888888888888',
        organizationMembers: [{ deactivatedAt: timestamp, role: 'member' }],
      },
    ],
  })
  const response = await fixture.app.inject({ method: 'GET', url: '/api/users' })

  assert.equal(response.statusCode, 200)
  const data = response.json().data as Array<Record<string, unknown>>
  assert.deepEqual(data.map((user) => user.id), [userId, otherUserId])
  for (const user of data) {
    assert.equal('deactivatedAt' in user, false)
  }
  assert.deepEqual(data[1]?.channelIds, [channelId])
  assert.equal(data[1]?.displayName, 'Local Owner')
  await fixture.app.close()
})

test('unbound owner keeps the management record', async () => {
  const deactivated = {
    ...unboundUser,
    channelMembers: [{ channelId: privateChannelId }],
    id: otherUserId,
    organizationMembers: [{ deactivatedAt: timestamp, role: 'member' }],
  }
  const fixture = await makeApp({ externalId: null, users: [unboundUser, deactivated] })
  const response = await fixture.app.inject({ method: 'GET', url: '/api/users' })

  assert.equal(response.statusCode, 200)
  const data = response.json().data as Array<Record<string, unknown>>
  assert.equal(data.length, 2)
  assert.equal(data[1]?.deactivatedAt, timestamp.toISOString())
  assert.deepEqual(data[1]?.channelIds, [privateChannelId])
  await fixture.app.close()
})

test('bound organization requires a current UOA identity', async () => {
  const fixture = await makeApp({ hasIdentity: false })
  const response = await fixture.app.inject({ method: 'GET', url: '/api/users' })

  assert.equal(response.statusCode, 403)
  assert.equal(response.json().error.code, 'UOA_SESSION_REQUIRED')
  assert.deepEqual(fixture.calls(), { roster: 0, users: 0 })
  await fixture.app.close()
})

for (const failure of [
  {
    code: 'TEAM_MEMBERS_REJECTED',
    error: new UoaRosterRejectedError('denied', 403),
    status: 403,
  },
  {
    code: 'UOA_DIRECTORY_UNAVAILABLE',
    error: new UoaRosterUnavailableError('offline'),
    status: 502,
  },
]) {
  test(`upstream ${failure.status} never falls back to local identities`, async () => {
    const fixture = await makeApp({ people: async () => { throw failure.error } })
    const response = await fixture.app.inject({ method: 'GET', url: '/api/users' })

    assert.equal(response.statusCode, failure.status)
    assert.equal(response.json().error.code, failure.code)
    assert.deepEqual(fixture.calls(), { roster: 1, users: 0 })
    await fixture.app.close()
  })
}

test('a live roster with missing profile or role does not fall back to copied user fields', async () => {
  const fixture = await makeApp({ people: async () => [{ ...member, displayName: null, orgRole: null }] })
  const response = await fixture.app.inject({ method: 'GET', url: '/api/users' })

  assert.equal(response.statusCode, 200)
  const [record] = response.json().data as Array<Record<string, unknown>>
  assert.equal(record?.id, userId)
  assert.equal(record?.displayName, null)
  assert.equal(record?.email, member.email)
  assert.equal(record?.role, null)
  // The route still joins stable IDs to Nessie-owned status/channel data; the
  // absent UOA fields above must remain null despite copied local profiles.
  assert.deepEqual(fixture.calls(), { roster: 1, users: 1 })
  await fixture.app.close()
})

test('an unbound organization retains the local directory path', async () => {
  const fixture = await makeApp({ externalId: null, users: [unboundUser] })
  const response = await fixture.app.inject({ method: 'GET', url: '/api/users' })

  assert.equal(response.statusCode, 200)
  assert.equal(response.json().data[0].displayName, unboundUser.displayName)
  assert.equal(response.json().data[0].email, unboundUser.email)
  assert.deepEqual(fixture.calls(), { roster: 0, users: 1 })
  await fixture.app.close()
})
