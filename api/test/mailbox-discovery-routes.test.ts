import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerMailboxConnectionRoutes } from '../src/routes/mailbox-connections.js'

const ORGANIZATION_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const TEAM_ID = '33333333-3333-4333-8333-333333333333'
const OTHER_TEAM_ID = '55555555-5555-4555-8555-555555555555'
const CONNECTION_ID = '44444444-4444-4444-8444-444444444444'

const actorContext = (role: 'admin' | 'member' | 'owner' = 'owner'): AuthorizedActionContext => ({
  actor: { actorId: USER_ID, actorType: 'user', roles: [role] },
  actionContext: { requestId: 'mailbox-discovery-route-test' },
  tenant: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
})

const GMAIL_READ = 'https://www.googleapis.com/auth/gmail.readonly'

const makeApp = (input: {
  comms?: boolean | { disabledCapabilities?: string[]; grantedScopes: string[]; status: string }
  own?: boolean
  role?: 'admin' | 'member' | 'owner'
  shared?: boolean
}) => {
  const seen = { mailboxWhere: [] as unknown[], commsWhere: [] as unknown[] }
  const prisma = {
    commsConnection: {
      findFirst: async (args: { where: { ownerUserId: string } }) => {
        seen.commsWhere.push(args.where)
        if (!input.comms || args.where.ownerUserId !== USER_ID) return null
        return { id: CONNECTION_ID, ...(input.comms === true
          ? { grantedScopes: [GMAIL_READ], status: 'active' } : input.comms) }
      },
    },
    mailboxConnection: {
      findFirst: async (args: { where: { ownerUserId?: string; teamId?: string } }) => {
        seen.mailboxWhere.push(args.where)
        if (input.own && args.where.ownerUserId === USER_ID) return { id: CONNECTION_ID }
        if (input.shared && args.where.teamId === TEAM_ID) return { id: CONNECTION_ID }
        return null
      },
    },
  } as unknown as PrismaClient
  const app = Fastify()
  registerMailboxConnectionRoutes(app, {
    authSecret: 'test-secret',
    prisma,
    requireActorContext: () => actorContext(input.role),
  } as never)
  return { app, seen }
}

test('authenticated discovery returns a native provider result without probing a password', async () => {
  const { app } = makeApp({})
  await app.ready()
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/comms/mailbox-connections/discover',
      payload: { email: 'person@gmail.com' },
    })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().data.provider, 'google')
    assert.equal(response.json().data.authentication.strategy, 'oauth2')
  } finally {
    await app.close()
  }
})

test('discovery maps malformed addresses to a field-level 400', async () => {
  const { app } = makeApp({})
  await app.ready()
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/comms/mailbox-connections/discover',
      payload: { email: 'not-an-address' },
    })
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error.code, 'INVALID_EMAIL_ADDRESS')
    assert.equal(response.json().error.field, 'email')
  } finally {
    await app.close()
  }
})

test('discovery returns only the caller-owned personal or native duplicate hint', async () => {
  const own = makeApp({ own: true })
  await own.app.ready()
  try {
    const response = await own.app.inject({
      method: 'POST', url: '/api/v1/comms/mailbox-connections/discover', payload: { email: 'person@gmail.com' },
    })
    assert.deepEqual(response.json().data.existingConnection, {
      id: CONNECTION_ID, kind: 'mailbox_connection', scope: 'user',
    })
  } finally {
    await own.app.close()
  }

  const native = makeApp({ comms: true })
  await native.app.ready()
  try {
    const response = await native.app.inject({
      method: 'POST', url: '/api/v1/comms/mailbox-connections/discover', payload: { email: 'person@gmail.com' },
    })
    assert.deepEqual(response.json().data.existingConnection, {
      id: CONNECTION_ID, kind: 'comms_connection',
    })
  } finally {
    await native.app.close()
  }
})

test('a Google sign-in whose mail does not work is not an already connected mailbox', async () => {
  for (const comms of [
    { grantedScopes: ['https://www.googleapis.com/auth/calendar.readonly'], status: 'active' },
    { grantedScopes: [GMAIL_READ], status: 'needs_reauthorization' },
    // It can send and cannot read: no inbox an assistant could work in.
    { grantedScopes: ['https://www.googleapis.com/auth/gmail.send'], status: 'active' },
    // Its owner switched reading off here.
    { disabledCapabilities: ['gmail.read'], grantedScopes: [GMAIL_READ], status: 'active' },
  ]) {
    const { app, seen } = makeApp({ comms })
    await app.ready()
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/v1/comms/mailbox-connections/discover', payload: { email: 'person@gmail.com' },
      })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.existingConnection, undefined,
        'the flow continues to Google, which repairs that same account')
      assert.deepEqual((seen.commsWhere.at(-1) as { status: unknown }).status, { not: 'disconnected' },
        'a disconnected account never answers "already connected"')
    } finally {
      await app.close()
    }
  }
})

test('a Microsoft sign-in that needs signing in again continues to Microsoft', async () => {
  for (const [status, expected] of [
    ['needs_reauthorization', undefined], ['active', { id: CONNECTION_ID, kind: 'comms_connection' }],
  ] as const) {
    const { app } = makeApp({ comms: { grantedScopes: [], status } })
    await app.ready()
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/v1/comms/mailbox-connections/discover', payload: { email: 'person@outlook.com' },
      })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.provider, 'microsoft')
      assert.deepEqual(response.json().data.existingConnection, expected, status)
    } finally {
      await app.close()
    }
  }
})

test('a mailbox of your own that needs its password again is still yours to open, and a disabled one is not', async () => {
  const { app, seen } = makeApp({ own: true })
  await app.ready()
  try {
    await app.inject({
      method: 'POST', url: '/api/v1/comms/mailbox-connections/discover', payload: { email: 'person@fastmail.com' },
    })
    assert.deepEqual((seen.mailboxWhere[0] as { status: unknown }).status, { not: 'disabled' })
  } finally {
    await app.close()
  }
})

test('an address the person connected for Clients only is offered as their private mailbox', async () => {
  // The fake holds a team row; the route asks for it by the caller, the team and Clients-only.
  const { app, seen } = makeApp({ role: 'member', shared: true })
  await app.ready()
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/v1/comms/mailbox-connections/discover', payload: { email: 'person@fastmail.com' },
    })
    assert.deepEqual(response.json().data.existingConnection, {
      adoptable: true, id: CONNECTION_ID, kind: 'mailbox_connection', scope: 'team',
    })
    const where = seen.mailboxWhere.at(-1) as Record<string, unknown>
    assert.deepEqual([where.clientsOnly, where.createdByUserId, where.teamId, where.ownerUserId],
      [true, USER_ID, TEAM_ID, null], 'their own Clients address in this team, and nobody else’s')
  } finally {
    await app.close()
  }
})

test('a manager sees a duplicate only in the explicitly selected shared-team target', async () => {
  const { app, seen } = makeApp({ shared: true, role: 'admin' })
  await app.ready()
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/comms/mailbox-connections/discover',
      payload: { email: 'person@fastmail.com', scope: 'team', teamId: TEAM_ID },
    })
    assert.deepEqual(response.json().data.existingConnection, {
      id: CONNECTION_ID, kind: 'mailbox_connection', scope: 'team',
    })
    assert.deepEqual(seen.mailboxWhere.at(-1), {
      address: 'person@fastmail.com', clientsOnly: false, organizationId: ORGANIZATION_ID, teamId: TEAM_ID,
    })
    const other = await app.inject({
      method: 'POST', url: '/api/v1/comms/mailbox-connections/discover',
      payload: { email: 'person@fastmail.com', scope: 'team', teamId: OTHER_TEAM_ID },
    })
    assert.equal(other.statusCode, 200, other.body)
    assert.equal(other.json().data.existingConnection, undefined)
  } finally {
    await app.close()
  }
})

test('a member receives no cross-user or cross-team duplicate existence hint', async () => {
  const { app, seen } = makeApp({ role: 'member', shared: true })
  await app.ready()
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/comms/mailbox-connections/discover',
      payload: { email: 'person@gmail.com', scope: 'team', teamId: TEAM_ID },
    })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().data.existingConnection, undefined)
    // The fake holds a shared row but it is never queried for a non-manager.
    // Native rows use the same owner predicate, so another user's Google row
    // likewise cannot produce this hint.
    assert.equal(seen.mailboxWhere.some((where) => 'teamId' in (where as object)), false)
  } finally {
    await app.close()
  }
})
