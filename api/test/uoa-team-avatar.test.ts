import { beforeEach as beforeTransportTest } from 'node:test'
import { mockPinnedFetch } from '../../packages/runtime/test/mock-pinned-fetch.js'
beforeTransportTest(mockPinnedFetch)
import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveUoaTeam } from '../src/services/uoa-avatar.js'
import { actorContextFor, externalOrgId, externalTeamId, localTeamId, makeApp, makePrisma,
  multipartBody, organizationId, otherOrganizationId, otherTeamId, PNG_BYTES, stubFetch, teamId,
  UOA_TEST_BASE_URL, withUoaEnv, type StubCall } from './uoa-team-avatar-fixture.js'

test('resolveUoaTeam maps the session team to its UOA team', async () => {
  const prisma = makePrisma()

  assert.deepEqual(
    await resolveUoaTeam(prisma, { organizationId, teamId }),
    { externalOrgId, externalTeamId, name: 'Design' },
  )
  // A team with no UOA binding, no team in context, and a team in another
  // organization all resolve to nothing.
  assert.equal(
    await resolveUoaTeam(prisma, { organizationId, teamId: localTeamId }),
    null,
  )
  assert.equal(await resolveUoaTeam(prisma, { organizationId, teamId: null }), null)
  assert.equal(
    await resolveUoaTeam(prisma, {
      organizationId: otherOrganizationId,
      teamId,
    }),
    null,
  )
})

test('GET /api/v1/identity/team/avatar relays the company image for any member', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['member']))
    const calls: StubCall[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = stubFetch(
      calls,
      () =>
        new Response(PNG_BYTES, {
          headers: { 'content-type': 'image/png', 'x-uoa-avatar-source': 'uploaded' },
        }),
    )

    try {
      const response = await app.inject({ method: 'GET', url: '/api/v1/identity/team/avatar' })

      assert.equal(response.statusCode, 200)
      assert.equal(
        calls[0]?.url,
        `${UOA_TEST_BASE_URL}/org/organisations/${externalOrgId}/teams/${externalTeamId}/avatar`
          + '?domain=nessie.test&config_url=https%3A%2F%2Fnessie.test%2Fuoa%2Fconfig.jwt',
      )
      assert.match(calls[0]?.authorization ?? '', /^Bearer [0-9a-f]{64}$/)
      assert.equal(response.headers['content-type'], 'image/png')
      assert.equal(response.headers['x-content-type-options'], 'nosniff')
      assert.equal(response.headers['content-security-policy'], "default-src 'none'")
      assert.equal(response.headers['cache-control'], 'private, max-age=300')
      assert.deepEqual(response.rawPayload, PNG_BYTES)
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('GET /api/v1/identity/team/avatar 404s a team with no UOA team', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['owner'], { teamId: localTeamId }))
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      assert.fail('a team with no UOA binding must not reach UOA')
    }) as unknown as typeof fetch

    try {
      const response = await app.inject({ method: 'GET', url: '/api/v1/identity/team/avatar' })

      assert.equal(response.statusCode, 404)
      assert.equal(response.json().error.code, 'AVATAR_NOT_FOUND')
      assert.equal(response.headers['cache-control'], 'private, max-age=300')
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('PUT /api/v1/identity/team/avatar relays an owner or admin upload as multipart', async () => {
  for (const role of ['owner', 'admin']) {
    await withUoaEnv(async () => {
      const app = await makeApp(actorContextFor([role]))
      const calls: StubCall[] = []
      const originalFetch = globalThis.fetch
      type UploadedFile = { name: string; type: string; arrayBuffer(): Promise<ArrayBuffer> }
      const relay = { file: null as UploadedFile | null }
      globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method ?? 'GET',
          authorization: new Headers(init?.headers).get('authorization') ?? undefined,
        })
        const form = init?.body as unknown as { keys(): IterableIterator<string>;
          get(name: string): UploadedFile }
        assert.deepEqual([...form.keys()], ['file'])
        relay.file = form.get('file')
        return new Response(
          JSON.stringify({ ok: true, avatar: { source: 'uploaded' } }),
          { headers: { 'content-type': 'application/json' } },
        )
      }) as unknown as typeof fetch

      const body = multipartBody('file', 'logo.png', 'image/png', PNG_BYTES)
      try {
        const response = await app.inject({
          method: 'PUT',
          url: '/api/v1/identity/team/avatar',
          payload: body.payload,
          headers: body.headers,
        })

        assert.equal(response.statusCode, 200, `role ${role}`)
        assert.equal(response.json().data.ok, true)
        assert.equal(calls[0]?.method, 'PUT')
        assert.equal(
          calls[0]?.url,
          `${UOA_TEST_BASE_URL}/org/organisations/${externalOrgId}/teams/${externalTeamId}/avatar`
          + '?domain=nessie.test&config_url=https%3A%2F%2Fnessie.test%2Fuoa%2Fconfig.jwt',
        )
        // UOA wants exactly one part named "file".
        assert.ok(relay.file)
        assert.equal(relay.file.name, 'logo.png')
        assert.equal(relay.file.type, 'image/png')
        assert.deepEqual(Buffer.from(await relay.file.arrayBuffer()), PNG_BYTES)
      } finally {
        globalThis.fetch = originalFetch
        await app.close()
      }
    })
  }
})

test('PUT and DELETE /api/v1/identity/team/avatar reject non-admin members', async () => {
  for (const role of ['member', 'viewer']) {
    await withUoaEnv(async () => {
      const app = await makeApp(actorContextFor([role]))
      const originalFetch = globalThis.fetch
      globalThis.fetch = (async () => {
        assert.fail(`a ${role} must never reach the full-trust domain-hash relay`)
      }) as unknown as typeof fetch

      const body = multipartBody('file', 'logo.png', 'image/png', PNG_BYTES)
      try {
        const put = await app.inject({
          method: 'PUT',
          url: '/api/v1/identity/team/avatar',
          payload: body.payload,
          headers: body.headers,
        })
        assert.equal(put.statusCode, 403, `role ${role}`)
        assert.equal(put.json().error.code, 'FORBIDDEN')

        const removed = await app.inject({
          method: 'DELETE',
          url: '/api/v1/identity/team/avatar',
        })
        assert.equal(removed.statusCode, 403, `role ${role}`)
      } finally {
        globalThis.fetch = originalFetch
        await app.close()
      }
    })
  }
})

test('PUT /api/v1/identity/team/avatar rejects a non-raster upload before relaying', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['owner']))
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      assert.fail('an unsupported type must not reach UOA')
    }) as unknown as typeof fetch

    const body = multipartBody(
      'file',
      'logo.svg',
      'image/svg+xml',
      Buffer.from('<svg/>'),
    )
    try {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/identity/team/avatar',
        payload: body.payload,
        headers: body.headers,
      })

      assert.equal(response.statusCode, 415)
      assert.equal(response.json().error.code, 'UNSUPPORTED_IMAGE_TYPE')
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('PUT /api/v1/identity/team/avatar rejects an image over the 1 MiB ceiling', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['owner']))
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () => {
      assert.fail('an oversize image must not reach UOA')
    }) as unknown as typeof fetch

    const body = multipartBody(
      'file',
      'huge.png',
      'image/png',
      Buffer.alloc(1024 * 1024 + 512, 1),
    )
    try {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/identity/team/avatar',
        payload: body.payload,
        headers: body.headers,
      })

      assert.equal(response.statusCode, 413)
      assert.equal(response.json().error.code, 'FILE_TOO_LARGE')
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('PUT /api/v1/identity/team/avatar surfaces a UOA rejection as a 400', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['owner']))
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response('{"error":{"code":"INVALID"}}', {
        status: 400,
      })) as unknown as typeof fetch

    const body = multipartBody('file', 'logo.png', 'image/png', PNG_BYTES)
    try {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/identity/team/avatar',
        payload: body.payload,
        headers: body.headers,
      })

      assert.equal(response.statusCode, 400)
      assert.equal(response.json().error.code, 'TEAM_AVATAR_REJECTED')
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('DELETE /api/v1/identity/team/avatar clears the image for an owner', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['owner']))
    const calls: StubCall[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = stubFetch(
      calls,
      () => new Response(JSON.stringify({ ok: true })),
    )

    try {
      const response = await app.inject({
        method: 'DELETE',
        url: '/api/v1/identity/team/avatar',
      })

      assert.equal(response.statusCode, 200)
      assert.equal(response.json().data.ok, true)
      assert.equal(calls[0]?.method, 'DELETE')
      assert.equal(
        calls[0]?.url,
        `${UOA_TEST_BASE_URL}/org/organisations/${externalOrgId}/teams/${externalTeamId}/avatar`
          + '?domain=nessie.test&config_url=https%3A%2F%2Fnessie.test%2Fuoa%2Fconfig.jwt',
      )
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('GET /api/v1/identity/team/avatar reports an upstream failure as 502', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['member']))
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response('boom', { status: 503 })) as unknown as typeof fetch

    try {
      const response = await app.inject({ method: 'GET', url: '/api/v1/identity/team/avatar' })

      assert.equal(response.statusCode, 502)
      assert.equal(response.json().error.code, 'UOA_AVATAR_UNAVAILABLE')
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('team avatar routes fail closed without upstream calls when UOA is not configured', async () => {
  const previous = process.env.UOA_DOMAIN
  delete process.env.UOA_DOMAIN
  const app = await makeApp(actorContextFor(['owner']))
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => {
    assert.fail('an unconfigured deployment must not call UOA')
  }) as unknown as typeof fetch

  try {
    const read = await app.inject({ method: 'GET', url: '/api/v1/identity/team/avatar' })
    assert.equal(read.statusCode, 502)
    assert.equal(read.json().error.code, 'UOA_AVATAR_UNAVAILABLE')

    const removed = await app.inject({ method: 'DELETE', url: '/api/v1/identity/team/avatar' })
    assert.equal(removed.statusCode, 502)
  } finally {
    globalThis.fetch = originalFetch
    if (previous === undefined) delete process.env.UOA_DOMAIN
    else process.env.UOA_DOMAIN = previous
    await app.close()
  }
})

/**
 * The `/org/*` relay is the whole reason a team picture can be overridden
 * at all for a tenant whose UOA organisation was founded somewhere other than
 * Nessie's own domain: `/domain/teams/:teamId/avatar` scopes to organisations
 * *created on* the calling domain and answers the generic 404 for every other
 * one — GET included, which is what drew initials in settings while the rail
 * showed the team's real SSO icon from UOA's public image. `/org/*` is
 * scoped by the acting person instead, so the assertion is the fix, not a
 * decoration.
 */
const ORG_AVATAR_PATH =
  `/org/organisations/${externalOrgId}/teams/${externalTeamId}/avatar`

test('a UOA session relays the team avatar as the signed-in person', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['member'], { uoa: true }))
    const calls: StubCall[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = stubFetch(
      calls,
      () => new Response(PNG_BYTES, { headers: { 'content-type': 'image/png' } }),
    )

    try {
      const response = await app.inject({ method: 'GET', url: '/api/v1/identity/team/avatar' })

      assert.equal(response.statusCode, 200)
      const url = new URL(calls[0]?.url ?? '')
      assert.equal(url.pathname, ORG_AVATAR_PATH)
      // `/org/*` runs the config verifier, so the signed config must be named.
      assert.equal(url.searchParams.get('config_url'), 'https://nessie.test/uoa/config.jwt')
      assert.ok(calls[0]?.subjectAssertion, 'the person is asserted, not the tenant')
      assert.match(calls[0]?.authorization ?? '', /^Bearer [0-9a-f]{64}$/)
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('a UOA session uploads and clears through the org-scoped route', async () => {
  await withUoaEnv(async () => {
    const app = await makeApp(actorContextFor(['admin'], { uoa: true }))
    const calls: StubCall[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = stubFetch(calls, () => new Response(JSON.stringify({ ok: true })))

    const body = multipartBody('file', 'logo.png', 'image/png', PNG_BYTES)
    try {
      const put = await app.inject({
        method: 'PUT',
        url: '/api/v1/identity/team/avatar',
        payload: body.payload,
        headers: body.headers,
      })
      assert.equal(put.statusCode, 200)

      const removed = await app.inject({ method: 'DELETE', url: '/api/v1/identity/team/avatar' })
      assert.equal(removed.statusCode, 200)

      assert.deepEqual(
        calls.map((call) => [call.method, new URL(call.url).pathname]),
        [['PUT', ORG_AVATAR_PATH], ['DELETE', ORG_AVATAR_PATH]],
      )
      for (const call of calls) {
        assert.ok(call.subjectAssertion, `${call.method} must assert the person`)
      }
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('a UOA session refuses another team without a matching original', async () => {
  await withUoaEnv(async () => {
    // The picker reads teams the session is not standing in. UOA pins an
    // assertion to the asserted team, so a foreign team id can never ride
    // one — the read has to fall back to the domain-scoped route.
    const app = await makeApp(actorContextFor(['owner'], { teamId: otherTeamId, uoa: true }))
    const calls: StubCall[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = stubFetch(
      calls,
      () => new Response(PNG_BYTES, { headers: { 'content-type': 'image/png' } }),
    )

    try {
      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/identity/teams/${otherTeamId}/avatar`,
      })

      assert.equal(response.statusCode, 403)
      assert.deepEqual(calls, [])
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})

test('a UOA capability refusal is not reported as a bad image', async () => {
  await withUoaEnv(async () => {
    // Only `/org/*` can 403 — it re-resolves the person's own `teams.manage`
    // capability, while `/domain/*` applies no role check at all. A Nessie
    // admin who lacks that UOA capability must not be told to fix an image
    // that was never the problem.
    const app = await makeApp(actorContextFor(['admin'], { uoa: true }))
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response('{"code":"INSUFFICIENT_ORG_ROLE"}', {
        status: 403,
      })) as unknown as typeof fetch

    const body = multipartBody('file', 'logo.png', 'image/png', PNG_BYTES)
    try {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/identity/team/avatar',
        payload: body.payload,
        headers: body.headers,
      })

      assert.equal(response.statusCode, 403)
      assert.equal(response.json().error.code, 'TEAM_AVATAR_REJECTED')
      assert.match(response.json().error.message, /permission/)
      assert.doesNotMatch(response.json().error.message, /PNG/)
    } finally {
      globalThis.fetch = originalFetch
      await app.close()
    }
  })
})
