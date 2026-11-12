import assert from 'node:assert/strict'
import test from 'node:test'
import { actorContextFor, externalOrgId, externalTeamId, localTeamId, makeApp,
  forbidUpstream, rosterDeps, withUoaEnv, type StubCall } from './uoa-team-members-fixture.js'

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const dbTest = process.env.DATABASE_URL ? test : test.skip
const avatarPath = (subject: string) =>
  `/org/organisations/${externalOrgId}/teams/${externalTeamId}/people/${subject}/avatar`
const image = () => new Response(PNG_BYTES, {
  headers: { 'content-type': 'image/png', 'x-uoa-avatar-source': 'uploaded' },
})

dbTest('the 101st person uses the exact-team avatar endpoint without a first-page roster gate', async () => {
  await withUoaEnv(async () => {
    const calls: StubCall[] = []
    const app = await makeApp(actorContextFor(['member']), rosterDeps(calls, call => {
      assert.equal(new URL(call.url).pathname, avatarPath('usr_101'))
      return image()
    }))
    try {
      const response = await app.inject({ url: '/api/team/members/usr_101/avatar' })
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(response.rawPayload, PNG_BYTES)
      assert.equal(response.headers['content-type'], 'image/png')
      assert.equal(response.headers['x-content-type-options'], 'nosniff')
      assert.equal(response.headers['content-security-policy'], "default-src 'none'")
      assert.equal(response.headers['cache-control'], 'private, max-age=300')
      assert.equal(response.headers['x-uoa-avatar-source'], 'uploaded')
      assert.equal(calls.length, 1)
      assert.ok(calls[0]?.subjectAssertion, 'the fixture verifies the original caller signature and custody')
      assert.equal(calls[0]?.hasAccessToken, false)
    } finally { await app.close() }
  })
})

dbTest('revoked and sibling-team people cannot reuse a cached roster admission', async () => {
  await withUoaEnv(async () => {
    let revoked = false
    const calls: StubCall[] = []
    const app = await makeApp(actorContextFor(['member']), rosterDeps(calls, call => {
      const path = new URL(call.url).pathname
      assert.ok(path === avatarPath('usr_101') || path === avatarPath('usr_sibling'))
      return revoked || path === avatarPath('usr_sibling') ? new Response(null, { status: 404 }) : image()
    }))
    try {
      assert.equal((await app.inject({ url: '/api/team/members/usr_101/avatar' })).statusCode, 200)
      revoked = true
      for (const subject of ['usr_101', 'usr_sibling']) {
        const response = await app.inject({ url: `/api/team/members/${subject}/avatar` })
        assert.equal(response.statusCode, 404)
        assert.equal(response.json().error.code, 'AVATAR_NOT_FOUND')
      }
      assert.equal(calls.length, 3, 'every server read asks the scoped upstream; none uses a roster cache')
    } finally { await app.close() }
  })
})

dbTest('missing original identity and a sibling-team assertion fail before avatar egress', async () => {
  await withUoaEnv(async () => {
    for (const missing of [false, true]) {
      const actor = actorContextFor(['owner'])
      actor.actionContext.uoaIdentity = missing ? undefined
        : { ...actor.actionContext.uoaIdentity!, teamId: 'team_sibling' }
      const app = await makeApp(actor, forbidUpstream('no matching original custody'))
      try {
        assert.equal((await app.inject({ url: '/api/team/members/usr_101/avatar' })).statusCode, 403)
      } finally { await app.close() }
    }
  })
})

dbTest('an unbound team cannot reach a domain-wide avatar fallback', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['owner'], { teamId: localTeamId }),
      forbidUpstream('an unlinked team must not reach UOA'))
    try {
      const response = await app.inject({ url: '/api/team/members/usr_101/avatar' })
      assert.equal(response.statusCode, 404)
      assert.equal(response.json().error.code, 'TEAM_NOT_LINKED')
    } finally { await app.close() }
  })
})

dbTest('an upstream outage is retryable and does not become a cached missing picture', async () => {
  await withUoaEnv(async () => {
    let unavailable = true
    const app = await makeApp(actorContextFor(['member']), rosterDeps([], call => {
      assert.equal(new URL(call.url).pathname, avatarPath('usr_101'))
      return unavailable ? new Response('gateway', { status: 503 }) : image()
    }))
    try {
      const response = await app.inject({ url: '/api/team/members/usr_101/avatar' })
      assert.equal(response.statusCode, 502)
      assert.equal(response.json().error.code, 'UOA_AVATAR_UNAVAILABLE')
      unavailable = false
      assert.equal((await app.inject({ url: '/api/team/members/usr_101/avatar' })).statusCode, 200)
    } finally { await app.close() }
  })
})

test('the member avatar route is inert when UOA is not configured', async () => {
  const previous = process.env.UOA_DOMAIN
  delete process.env.UOA_DOMAIN
  const app = await makeApp(actorContextFor(['owner']), forbidUpstream('UOA is not configured'))
  try {
    const response = await app.inject({ url: '/api/team/members/usr_101/avatar' })
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'TEAM_NOT_LINKED')
  } finally {
    if (previous === undefined) delete process.env.UOA_DOMAIN
    else process.env.UOA_DOMAIN = previous
    await app.close()
  }
})
