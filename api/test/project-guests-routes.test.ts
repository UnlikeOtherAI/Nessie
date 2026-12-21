import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { registerProjectGuestRoutes } from '../src/routes/project-guests.js'
import { createUoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import {
  actorContextFor, forbidUpstream, json, makePrisma, rosterDeps, withUoaEnv, type StubCall,
} from './uoa-team-members-fixture.js'

const shared = '00000000-0000-4000-8000-0000000000a1'
const protectedElsewhere = '00000000-0000-4000-8000-0000000000a2'

type Store = { invitations: { reference: string; projectIds: string[] }[]; family?: boolean }

const makeStorePrisma = (store: Store): PrismaClient => {
  const base = makePrisma() as unknown as Record<string, unknown>
  return {
    ...base,
    scopedSetting: {
      findFirst: async () => null,
      findMany: async ({ where }: { where: { teamId: { in: string[] } } }) => store.family
        ? where.teamId.in.map((teamId) => ({ teamId, value: 'family' }))
        : [],
    },
    // Only `shared` is a project this inviter is in, or a public one.
    project: {
      findMany: async ({ where }: { where: { id?: { in: string[] } } }) =>
        (where.id?.in ?? [shared]).filter((id) => id === shared).map((id) => ({ id, name: 'Website relaunch' })),
    },
    projectGuestInvitation: {
      create: async ({ data }: { data: { reference: string; projectIds: string[] } }) => {
        store.invitations.push({ reference: data.reference, projectIds: data.projectIds })
        return data
      },
      deleteMany: async ({ where }: { where: { reference: string | { notIn: string[] } } }) => {
        const before = store.invitations.length
        const { reference } = where
        // A clean-up of old ones names what to keep; this store's are old unless it names them.
        store.invitations = store.invitations.filter((row) => typeof reference === 'string'
          ? row.reference !== reference : reference.notIn.includes(row.reference))
        return { count: before - store.invitations.length }
      },
    },
    auditEvent: { create: async () => ({}) },
  } as unknown as PrismaClient
}

const makeGuestApp = async (
  actorContext: AuthorizedActionContext,
  store: Store,
  deps: Parameters<typeof registerProjectGuestRoutes>[2],
) => {
  const app = Fastify({ logger: false })
  registerProjectGuestRoutes(app, {
    prisma: makeStorePrisma(store),
    uoaIdentityDirectory: createUoaIdentityDirectory({ rosterDeps: deps }),
    requireActorContext: () => actorContext,
  } as unknown as Parameters<typeof registerProjectGuestRoutes>[1], deps)
  return app
}

const invite = (projectIds: string[]) => ({
  method: 'POST' as const, url: '/api/v1/identity/team/guest-invitations',
  payload: { email: 'alex@outside.test', projectIds },
})

test('a guest invitation never shares a project the inviter could not give away', async () => {
  await withUoaEnv(async () => {
    const store: Store = { invitations: [] }
    const app = await makeGuestApp(actorContextFor(['admin']), store,
      forbidUpstream('nothing is sent for a project the inviter cannot share'))
    try {
      const response = await app.inject(invite([shared, protectedElsewhere]))
      assert.equal(response.statusCode, 403)
      assert.equal(response.json().error.code, 'PROJECT_NOT_SHAREABLE')
      assert.deepEqual(store.invitations, [])
    } finally {
      await app.close()
    }
  })
})

test('a family team has no project guests', async () => {
  await withUoaEnv(async () => {
    const store: Store = { invitations: [], family: true }
    const app = await makeGuestApp(actorContextFor(['owner']), store,
      forbidUpstream('a family team never sends a guest invitation'))
    try {
      const response = await app.inject(invite([shared]))
      assert.equal(response.statusCode, 409)
      assert.equal(response.json().error.code, 'GUESTS_NOT_AVAILABLE')
      assert.deepEqual(store.invitations, [])
    } finally {
      await app.close()
    }
  })
})

test('a guest invitation keeps its projects under the reference UnlikeOtherAI carries', async () => {
  await withUoaEnv(async () => {
    const store: Store = { invitations: [] }
    const calls: StubCall[] = []
    let sentReference: string | undefined
    const app = await makeGuestApp(actorContextFor(['admin']), store, rosterDeps(calls, (call) => {
      if (call.method === 'POST') {
        const body = JSON.parse(call.body ?? '{}') as { teamRole?: string; clientReference?: string }
        assert.equal(body.teamRole, 'guest')
        sentReference = body.clientReference
        return json({ status: 'ok' })
      }
      return json({ data: [{ id: 'inv_1', email: 'alex@outside.test', teamRole: 'guest',
        clientReference: sentReference, status: 'pending' }], meta: { hasMore: false },
      permissions: { createInvitation: true, viewPendingInvitations: true } })
    }))
    // Declined long ago: UnlikeOtherAI no longer lists it, so nobody can use what it shared.
    store.invitations.push({ reference: '00000000-0000-4000-8000-0000000000b1', projectIds: [shared] })
    try {
      const response = await app.inject(invite([shared]))
      assert.equal(response.statusCode, 200, response.body)
      assert.ok(sentReference)
      assert.deepEqual(store.invitations, [{ reference: sentReference, projectIds: [shared] }])
      assert.ok(calls.every((call) => call.subjectAssertion), 'UnlikeOtherAI decides as the inviting person')
    } finally {
      await app.close()
    }
  })
})

test('when UnlikeOtherAI sends nothing, the stored projects go and the inviter is told why', async () => {
  await withUoaEnv(async () => {
    const store: Store = { invitations: [] }
    const app = await makeGuestApp(actorContextFor(['admin']), store, rosterDeps([], (call) =>
      call.method === 'POST' ? json({ status: 'ok' }) : json({ data: [], meta: { hasMore: false } })))
    try {
      const response = await app.inject(invite([shared]))
      assert.equal(response.statusCode, 409)
      assert.equal(response.json().error.code, 'GUEST_INVITATION_NOT_CREATED')
      assert.deepEqual(store.invitations, [])
    } finally {
      await app.close()
    }
  })
})

test('a refused guest invitation leaves nothing stored', async () => {
  await withUoaEnv(async () => {
    const store: Store = { invitations: [] }
    const app = await makeGuestApp(actorContextFor(['member']), store, rosterDeps([], () =>
      json({ error: { code: 'FORBIDDEN' } }, 403)))
    try {
      const response = await app.inject(invite([shared]))
      assert.notEqual(response.statusCode, 200)
      assert.deepEqual(store.invitations, [])
    } finally {
      await app.close()
    }
  })
})

const guestId = '00000000-0000-4000-8000-0000000000b1'
const change = { method: 'PUT' as const, url: `/api/v1/identity/team/guests/${guestId}/projects`,
  payload: { projectIds: [shared] } }
const removal = { method: 'DELETE' as const, url: '/api/v1/identity/team/guests/usr_alex' }

/** UnlikeOtherAI's live roster: one guest, and whether the person asking manages the team. */
const guestRoster = (manages: boolean) => json({
  data: [{ userId: 'usr_alex', teamRole: 'guest', status: 'ACTIVE', name: 'Alex' }],
  meta: { hasMore: false },
  permissions: { addMember: manages, removeMember: manages },
})

test('only someone who manages the team changes or removes a guest', async () => {
  await withUoaEnv(async () => {
    // The organisation role a session carries does not decide it, either way.
    for (const organisationRole of ['member', 'admin']) {
      const calls: StubCall[] = []
      const app = await makeGuestApp(actorContextFor([organisationRole]), { invitations: [] },
        rosterDeps(calls, () => guestRoster(false)))
      try {
        for (const request of [change, removal]) {
          const response = await app.inject(request)
          assert.equal(response.statusCode, 403, response.body)
          assert.equal(response.json().error.code, 'TEAM_ADMIN_REQUIRED')
        }
        assert.ok(calls.every((call) => call.method === 'GET'), 'nothing is asked for beyond the permission')
        assert.ok(calls.every((call) => call.subjectAssertion), 'UnlikeOtherAI answers for the person asking')
      } finally {
        await app.close()
      }
    }
  })
})

test('a team admin who is an ordinary organisation member removes a guest', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeGuestApp(actorContextFor(['member']), { invitations: [] },
      rosterDeps(calls, (call) => call.method === 'DELETE' ? json({ ok: true }) : guestRoster(true)))
    try {
      const response = await app.inject(removal)
      assert.equal(response.statusCode, 200, response.body)
      const removed = calls.filter((call) => call.method === 'DELETE')
      assert.equal(removed.length, 1)
      assert.match(removed[0]?.url ?? '', /\/members\/usr_alex/)
      assert.ok(removed[0]?.subjectAssertion, 'UnlikeOtherAI decides as the person removing them')
    } finally {
      await app.close()
    }
  })
})
