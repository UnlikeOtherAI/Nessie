import assert from 'node:assert/strict'
import test from 'node:test'

import { ChannelRecordSchema } from '@nessie/schemas'

import { z } from 'zod'

import { ApiClientError, createApiClient, directResponse } from '../src/api-client.js'

const withMockFetch = async (
  mock: typeof fetch,
  run: () => Promise<void>,
): Promise<void> => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = mock
  try {
    await run()
  } finally {
    globalThis.fetch = originalFetch
  }
}

test('a GET 401 retries with the replacement access token and the original request headers', async () => {
  const requests: Array<{ authorization: string | null; contract: string | null; url: string }> = []
  let refreshCalls = 0
  await withMockFetch(
    async (input, init) => {
      const headers = new Headers(init?.headers)
      requests.push({
        authorization: headers.get('authorization'),
        contract: headers.get('x-example-contract'),
        url: String(input),
      })
      if (requests.length === 1) {
        return Response.json(
          { error: { message: 'Session renewal required' } },
          { status: 401 },
        )
      }
      return Response.json({ data: { remainingCredits: 12_500 } })
    },
    async () => {
      const client = createApiClient({
        baseUrl: 'https://api.nessie.works/',
        token: 'expired-access-token',
        onUnauthorized: async () => {
          refreshCalls += 1
          return 'renewed-access-token'
        },
      })
      assert.deepEqual(
        await client.get('/api/v1/billing-platform/billing/statement', undefined, { 'x-example-contract': '2' }),
        { remainingCredits: 12_500 },
      )
    },
  )

  assert.equal(refreshCalls, 1)
  assert.deepEqual(requests, [
    {
      authorization: 'Bearer expired-access-token',
      contract: '2',
      url: 'https://api.nessie.works/api/v1/billing-platform/billing/statement',
    },
    {
      authorization: 'Bearer renewed-access-token',
      contract: '2',
      url: 'https://api.nessie.works/api/v1/billing-platform/billing/statement',
    },
  ])
})

test('a rejected renewal surfaces the original 401 without retrying', async () => {
  let requestCalls = 0
  let refreshCalls = 0
  await withMockFetch(
    async () => {
      requestCalls += 1
      return Response.json(
        { error: { message: 'Session renewal required' } },
        { status: 401 },
      )
    },
    async () => {
      const client = createApiClient({
        baseUrl: 'https://api.nessie.works',
        token: 'expired-access-token',
        onUnauthorized: async () => {
          refreshCalls += 1
          return null
        },
      })
      await assert.rejects(
        client.post('/api/v1/billing-platform/billing/top-ups', { credits: 50_000 }),
        /Session renewal required/,
      )
    },
  )

  assert.equal(requestCalls, 1)
  assert.equal(refreshCalls, 1)
})

test('a provider-auth dependency failure does not renew or replay the request', async () => {
  let requests = 0
  let refreshCalls = 0
  await withMockFetch(async () => {
    requests += 1
    return Response.json({ error: {
      code: 'MCP_INSTANCE_PROBE_AUTH_REJECTED', message: 'The connected app rejected this sign-in',
    } }, { status: 424 })
  }, async () => {
    const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 'valid',
      onUnauthorized: async () => { refreshCalls += 1; return 'renewed' } })
    await assert.rejects(client.post('/api/v1/integrations/mcp/instances/id/test', {}),
      /The connected app rejected this sign-in/)
  })
  assert.equal(requests, 1)
  assert.equal(refreshCalls, 0)
})

test('a second 401 is terminal and never starts a renewal loop', async () => {
  let requestCalls = 0
  let refreshCalls = 0
  await withMockFetch(
    async () => {
      requestCalls += 1
      return Response.json(
        { error: { message: 'Session was revoked' } },
        { status: 401 },
      )
    },
    async () => {
      const client = createApiClient({
        baseUrl: 'https://api.nessie.works',
        token: 'expired-access-token',
        onUnauthorized: async () => {
          refreshCalls += 1
          return 'renewed-access-token'
        },
      })
      await assert.rejects(
        client.get('/api/v1/billing-platform/billing/statement'),
        /Session was revoked/,
      )
    },
  )

  assert.equal(requestCalls, 2)
  assert.equal(refreshCalls, 1)
})

const pageResponse = () =>
  Response.json({
    data: [{ id: 'a' }, { id: 'b' }],
    meta: { hasMore: true, nextCursor: 'c2', prevCursor: null, total: 134 },
  })

const channelRecord = {
  createdAt: '2026-09-12T12:00:00.000Z',
  defaultThreadId: '00000000-0000-4000-8000-000000000007',
  id: '00000000-0000-4000-8000-000000000001',
  label: 'Delivery',
  lastMessageAt: null,
  organizationId: '00000000-0000-4000-8000-000000000002',
  projectId: '00000000-0000-4000-8000-000000000003',
  projectName: 'Nessie',
  teamId: '00000000-0000-4000-8000-000000000004',
  teamName: 'Engineering',
  type: 'standard' as const,
  unreadCount: 0,
  updatedAt: '2026-09-12T12:00:00.000Z',
  viewerCanManage: true,
  // Required alongside `viewerCanManage`: placing an agent is owner-or-admin
  // standing while adding a person is any member, so the two are separate
  // server answers.
  viewerCanManageAgents: false,
  // Required too: whether the caller is in the room decides the composer, and
  // a record that omits it fails `ChannelRecordSchema.parse`.
  viewerIsMember: true,
  visibility: 'public' as const,
}

test('a direct endpoint validates the whole response and keeps the normal renewal path', async () => {
  const calls = z.object({ calls: z.array(z.string()) })
  const direct = directResponse(calls)
  const replies = [
    Response.json({}, { status: 401 }),
    Response.json({ calls: ['first'] }),
    Response.json({ calls: ['second'] }),
    Response.json({ calls: [false] }),
    Response.json({ data: { calls: [] } }),
    Response.json({ calls: [] }),
  ]
  let renewals = 0
  await withMockFetch(async () => replies.shift()!, async () => {
    const client = createApiClient({
      baseUrl: '', token: null, onUnauthorized: async () => { renewals += 1; return 'renewed' },
    })
    const invalid = (error: unknown) => error instanceof ApiClientError && error.code === 'INVALID_RESPONSE'
    assert.deepEqual(await client.get('/calls', direct), { calls: ['first'] })
    assert.equal(renewals, 1)
    assert.deepEqual(await client.post('/calls', {}, undefined, direct), { calls: ['second'] })
    await assert.rejects(client.get('/calls', direct), invalid)
    await assert.rejects(client.get('/calls', direct), invalid)
    await assert.rejects(client.get('/ordinary', calls), invalid)
    assert.equal(replies.length, 0)
  })
})

test('rejects a malformed successful response envelope', async () => {
  await withMockFetch(
    async () => Response.json({ channels: [] }),
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })
      await assert.rejects(
        client.get('/api/v1/messaging/channels', ChannelRecordSchema.array()),
        (error: unknown) => error instanceof ApiClientError
          && error.code === 'INVALID_RESPONSE'
          && error.status === 200,
      )
    },
  )
})

for (const [description, payload] of [
  ['a missing data property', {}],
  ['an error-only object', { error: { code: 'NOPE', message: 'not a success envelope' } }],
] as const) {
  test(`generic get and getPage reject ${description}`, async () => {
    await withMockFetch(
      async () => Response.json(payload),
      async () => {
        const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })
        const invalidResponse = (error: unknown): boolean => error instanceof ApiClientError
          && error.code === 'INVALID_RESPONSE'
          && error.status === 200

        await assert.rejects(client.get('/api/thing'), invalidResponse)
        await assert.rejects(client.getPage('/api/thing'), invalidResponse)
      },
    )
  })
}

test('generic get and getPage accept an explicit null data payload', async () => {
  await withMockFetch(
    async () => Response.json({ data: null, futureEnvelopeField: 'accepted' }),
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })
      assert.equal(await client.get<null>('/api/thing'), null)
      assert.equal((await client.getPage<null>('/api/thing')).data, null)
    },
  )
})

test('rejects a record that omits an authoritative required field', async () => {
  const withoutLabel = { ...channelRecord, label: undefined }
  await withMockFetch(
    async () => Response.json({ data: [withoutLabel] }),
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })
      await assert.rejects(
        client.get('/api/v1/messaging/channels', ChannelRecordSchema.array()),
        (error: unknown) => error instanceof ApiClientError
          && error.code === 'INVALID_RESPONSE',
      )
    },
  )
})

test('accepts additive fields when a canonical record schema parses a response', async () => {
  await withMockFetch(
    async () => Response.json({
      data: [{ ...channelRecord, futureServerField: 'accepted' }],
      meta: { hasMore: false, nextCursor: null, prevCursor: null },
    }),
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })
      const page = await client.getPage('/api/v1/messaging/channels', ChannelRecordSchema.array())

      assert.equal(page.data[0]?.id, channelRecord.id)
      assert.equal('futureServerField' in (page.data[0] ?? {}), false)
    },
  )
})

test('getPage keeps the envelope, because a list lives in its meta', async () => {
  // `get` unwraps to `payload.data`, which is right for a record or an array
  // and silently wrong for a paged list: the cursors and the total are in
  // `meta`, and a caller that lost them rendered an empty list with no next
  // page reachable.
  await withMockFetch(
    async () => pageResponse(),
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })

      const page = await client.getPage<Array<{ id: string }>>('/api/v1/workflows/audit-log?limit=25')
      assert.deepEqual(page.data, [{ id: 'a' }, { id: 'b' }])
      assert.deepEqual(page.meta, {
        hasMore: true,
        nextCursor: 'c2',
        prevCursor: null,
        total: 134,
      })

      const unwrapped = await client.get<Array<{ id: string }>>('/api/v1/workflows/audit-log?limit=25')
      assert.deepEqual(unwrapped, [{ id: 'a' }, { id: 'b' }], 'get still unwraps, unchanged')
    },
  )
})

test('postPage retains the cursor for a paged Knowledge search', async () => {
  await withMockFetch(
    async (_input, init) => {
      assert.equal(init?.method, 'POST')
      assert.deepEqual(JSON.parse(String(init?.body)), { labels: ['comms-saved-reply'], cursor: 'c1' })
      return pageResponse()
    },
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })
      const page = await client.postPage<Array<{ id: string }>>('/api/v1/knowledge/search', {
        labels: ['comms-saved-reply'], cursor: 'c1',
      })
      assert.equal(page.meta?.nextCursor, 'c2')
      assert.deepEqual(page.data, [{ id: 'a' }, { id: 'b' }])
    },
  )
})

test('getPage renews and retries on a 401 like every other method', async () => {
  let calls = 0
  await withMockFetch(
    async () => {
      calls += 1
      if (calls === 1) return Response.json({ error: { message: 'expired' } }, { status: 401 })
      return pageResponse()
    },
    async () => {
      const client = createApiClient({
        baseUrl: 'https://api.nessie.works',
        onUnauthorized: async () => 'renewed',
        token: 'expired',
      })

      const page = await client.getPage<Array<{ id: string }>>('/api/v1/workflows/audit-log')
      assert.equal(calls, 2, 'the request is retried once after renewal')
      assert.equal(page.meta?.total, 134, 'the retry still returns the envelope')
    },
  )
})

test('a 204 through the envelope path reports no data rather than throwing', async () => {
  await withMockFetch(
    async () => new Response(null, { status: 204 }),
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })

      const page = await client.getPage<null>('/api/thing')
      assert.equal(page.data, undefined)
      assert.equal(page.meta, undefined)
    },
  )
})

test('a caller can abort an in-flight post without bypassing session auth', async () => {
  const controller = new AbortController()
  let signal: AbortSignal | undefined
  await withMockFetch(
    async (_input, init) => {
      signal = init?.signal ?? undefined
      return Response.json({ data: { transcript: 'kept local' } })
    },
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })
      await client.post('/api/v1/messaging/voice/transcriptions', { audioBase64: 'AAAA' }, undefined, undefined, {
        signal: controller.signal,
      })
    },
  )

  assert.equal(signal, controller.signal)
})

test('a DELETE carries a JSON body when one is given, and none otherwise', async () => {
  const requests: Array<{ body: unknown; contentType: string | null; method: string | undefined }> = []
  await withMockFetch(
    async (_input, init) => {
      requests.push({
        body: init?.body ?? null,
        contentType: new Headers(init?.headers).get('content-type'),
        method: init?.method,
      })
      return new Response(null, { status: 204 })
    },
    async () => {
      const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 't' })
      await client.delete('/api/v1/tasks/t-1/attachments/a-1', { reason: 'Superseded by v2' })
      await client.delete('/api/v1/tasks/t-1/attachments/a-2')
    },
  )
  assert.deepEqual(requests, [
    { body: '{"reason":"Superseded by v2"}', contentType: 'application/json', method: 'DELETE' },
    { body: null, contentType: null, method: 'DELETE' },
  ])
})

test('a pre-flight renewal sends the renewed bearer instead of paying a 401 first', async () => {
  const authorizations: Array<string | null> = []
  const asked: Array<string | null> = []
  let resolveRenewal!: (token: string) => void
  const renewal = new Promise<string>((resolve) => { resolveRenewal = resolve })
  await withMockFetch(
    async (_input, init) => {
      authorizations.push(new Headers(init?.headers).get('authorization'))
      return Response.json({ data: { ok: true } })
    },
    async () => {
      const client = createApiClient({
        baseUrl: 'https://api.nessie.works',
        token: 'expired-access-token',
        onUnauthorized: async () => { throw new Error('no 401 is expected') },
        // Both requests ask; both wait for the one renewal.
        renewBeforeRequest: (token) => {
          asked.push(token)
          return token === 'expired-access-token' ? renewal : null
        },
      })
      const first = client.get('/api/v1/messaging/channels')
      const second = client.get('/api/v1/tasks/projects')
      await new Promise((resolve) => setTimeout(resolve, 0))
      assert.deepEqual(authorizations, [], 'nothing is sent with the expired bearer')
      resolveRenewal('renewed-access-token')
      await Promise.all([first, second])
      // A later request carries the renewed bearer and is not held at all.
      await client.get('/api/v1/agents')
    },
  )
  assert.deepEqual(asked, ['expired-access-token', 'expired-access-token', 'renewed-access-token'])
  assert.deepEqual(authorizations, [
    'Bearer renewed-access-token', 'Bearer renewed-access-token', 'Bearer renewed-access-token',
  ])
})

test('a pre-flight renewal that finds nothing sends the original bearer', async () => {
  const authorizations: Array<string | null> = []
  await withMockFetch(
    async (_input, init) => {
      authorizations.push(new Headers(init?.headers).get('authorization'))
      return Response.json({ data: { ok: true } })
    },
    async () => {
      const client = createApiClient({
        baseUrl: 'https://api.nessie.works', token: 'current-token',
        renewBeforeRequest: async () => null,
      })
      await client.get('/api/v1/messaging/channels')
    },
  )
  assert.deepEqual(authorizations, ['Bearer current-token'])
})

test('DELETE forwards cancellation through the authenticated client', async () => {
  const controller = new AbortController()
  await withMockFetch(async (_input, init) => {
    assert.equal(init?.method, 'DELETE')
    assert.equal(init?.signal, controller.signal)
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer current-token')
    return new Response(null, { status: 204 })
  }, async () => {
    const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 'current-token' })
    await client.delete('/api/v1/executors/retained-t3-import/grants/synthetic', undefined, { signal: controller.signal })
  })
})

test('a mutation retired during bearer renewal never reaches fetch', async () => {
  const controller = new AbortController()
  let finish!: (token: string) => void
  const renewal = new Promise<string>(resolve => { finish = resolve })
  await withMockFetch(async () => { throw new Error('Retired mutation must not dispatch') }, async () => {
    const client = createApiClient({ baseUrl: 'https://api.nessie.works', token: 'old-token',
      renewBeforeRequest: () => renewal })
    const pending = client.delete('/api/v1/executors/retained-t3-import/grants/synthetic', undefined,
      { signal: controller.signal })
    controller.abort()
    finish('renewed-token')
    await assert.rejects(pending, { name: 'AbortError' })
  })
})
