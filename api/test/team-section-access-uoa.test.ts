import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerTeamSectionAccess } from '../src/routes/team-section-access.js'
import type { RouteDeps } from '../src/routes/types.js'
import {
  actorContextFor, externalOrgId, externalTeamId, json, makePrisma, rosterDeps, teamId, teamRoster,
  withUoaEnv, type StubCall,
} from './uoa-team-members-fixture.js'

test('a bound roster authorizes the exact active subject and withdraws management immediately', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    let canManage = true
    const writes: string[] = []
    const app = Fastify()
    const prisma = {
      ...makePrisma(), organization: { findUniqueOrThrow: async () => ({ externalOrgId }) },
      scopedSetting: { findMany: async () => [] },
      user: {
        findUnique: async () => null,
        upsert: async ({ create }: { create: { uoaSub: string; email: null; displayName: null } }) => {
          assert.deepEqual(create, { uoaSub: 'usr_ada', email: null, displayName: null })
          return { id: 'person-reference' }
        },
      },
      guestSetup: { count: async () => 0 },
      teamSectionRule: {
        findMany: async () => [],
        upsert: async ({ create }: { create: { subject: string } }) => { writes.push(create.subject) },
      },
    }
    const deps = { prisma, requireActorContext: () => actorContextFor(['member']) } as unknown as RouteDeps
    const transport = rosterDeps(calls, () => json({
      ...teamRoster, permissions: { ...teamRoster.permissions, addMember: canManage },
    }))
    registerTeamSectionAccess(app, deps, transport)
    const url = (subject: string) => '/api/v1/identity/team/section-access?' + new URLSearchParams({ teamId, subject })
    const deny = (subject: string) => app.inject({ method: 'PATCH', url: url(subject),
      payload: { section: 'finance', allowed: false } })
    try {
      assert.equal((await app.inject(url('usr_ada'))).statusCode, 200)
      assert.equal((await deny('usr_grace')).statusCode, 404)
      assert.equal((await deny('not-a-member')).statusCode, 404)
      assert.equal((await deny('usr_ada')).statusCode, 200)
      canManage = false
      assert.equal((await deny('usr_ada')).statusCode, 403)
      assert.deepEqual(writes, ['person-reference'])
      assert.ok(calls.every(call => call.subjectAssertion && new URL(call.url).pathname
        === `/org/organisations/${externalOrgId}/teams/${externalTeamId}/members`))
    } finally { await app.close() }
  })
})
