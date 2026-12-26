import assert from 'node:assert/strict'
import test from 'node:test'

import {
  beginExternalAuth,
  claimPendingExternalAuth,
  clearPendingExternalAuthMatching,
  createCompletedExternalAuthCallbackCache,
  readPendingExternalAuth,
  type PkceStorage,
} from '../src/pkce.js'

const memoryStorage = (): PkceStorage & { entries: Map<string, string> } => {
  const entries = new Map<string, string>()
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    removeItem: (key) => {
      entries.delete(key)
    },
    setItem: (key, value) => {
      entries.set(key, value)
    },
  }
}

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

const stubAuthorizeEndpoint = (): void => {
  globalThis.fetch = (async () =>
    Response.json({ data: { authorizeUrl: 'https://idp.example.com/auth' } })) as typeof fetch
}

const beginInput = (storage: PkceStorage) => ({
  baseUrl: 'https://api.example.com',
  providerId: 'uoa',
  redirectUri: 'nessie://auth/callback',
  storage,
})

test('beginExternalAuth persists the exact recovery target, team hint, and sanitized return path', async () => {
  await withMockFetch(globalThis.fetch, async () => {
    stubAuthorizeEndpoint()
    const storage = memoryStorage()
    await beginExternalAuth({
      ...beginInput(storage),
      returnPath: '/channels?filter=mine',
      targetTeam: { organizationId: 'uoa-org-1', teamId: 'uoa-team-9' },
      teamHint: 'uoa-team-9',
    })

    const pending = readPendingExternalAuth(storage)
    assert.equal(pending?.targetTeam?.organizationId, 'uoa-org-1')
    assert.equal(pending?.targetTeam?.teamId, 'uoa-team-9')
    assert.equal(pending?.teamHint, 'uoa-team-9')
    assert.equal(pending?.returnPath, '/channels?filter=mine')
  })
})

test('beginExternalAuth drops an external or oversized return path and hint', async () => {
  await withMockFetch(globalThis.fetch, async () => {
    stubAuthorizeEndpoint()
    const storage = memoryStorage()
    await beginExternalAuth({
      ...beginInput(storage),
      returnPath: 'https://evil.example.com/steal',
      teamHint: `hint-${'x'.repeat(600)}`,
    })

    const pending = readPendingExternalAuth(storage)
    assert.equal(pending?.returnPath, undefined)
    assert.equal(pending?.teamHint, undefined)
  })
})

test('beginExternalAuth refuses an unbounded target team', async () => {
  const storage = memoryStorage()
  await assert.rejects(
    beginExternalAuth({
      ...beginInput(storage),
      targetTeam: { organizationId: `org-${'x'.repeat(600)}`, teamId: 'team-1' },
    }),
    /bounded organization and team ids/,
  )
  assert.equal(readPendingExternalAuth(storage), null)
})

test('readPendingExternalAuth discards a malformed or tampered record', () => {
  const storage = memoryStorage()
  storage.setItem(
    'nessie.pendingExternalAuth',
    JSON.stringify({
      codeVerifier: 'verifier',
      providerId: 'uoa',
      state: 'state',
      targetTeam: { organizationId: 42, teamId: 'team-1' },
    }),
  )
  assert.equal(readPendingExternalAuth(storage), null)
  // The discarded record is cleared, not left for a later callback.
  assert.equal(storage.entries.size, 0)
})

test('adding an account asks the provider for its chooser and remembers the intent', async () => {
  const requested: string[] = []
  await withMockFetch((async (input: RequestInfo | URL) => {
    requested.push(String(input))
    return Response.json({ data: { authorizeUrl: 'https://idp.example.com/auth' } })
  }) as typeof fetch, async () => {
    const storage = memoryStorage()
    await beginExternalAuth({ ...beginInput(storage), addAccount: true })
    assert.equal(new URL(requested[0] ?? '').searchParams.get('prompt'), 'select_account')
    assert.equal(readPendingExternalAuth(storage)?.addAccount, true)

    // An ordinary sign-in is exactly what it was: no prompt, no marker.
    clearPendingExternalAuthMatching(storage, readPendingExternalAuth(storage)?.state ?? '')
    await beginExternalAuth(beginInput(storage))
    assert.equal(new URL(requested[1] ?? '').searchParams.has('prompt'), false)
    assert.equal(readPendingExternalAuth(storage)?.addAccount, undefined)
  })
})

test('adding an account never doubles as a team-switch reauthorization', async () => {
  const storage = memoryStorage()
  await assert.rejects(
    beginExternalAuth({
      ...beginInput(storage),
      addAccount: true,
      targetTeam: { organizationId: 'uoa-org-1', teamId: 'uoa-team-9' },
    }),
    /cannot also reauthorize/,
  )
  assert.equal(readPendingExternalAuth(storage), null)

  for (const tampered of [
    { addAccount: 'yes' },
    { addAccount: true, targetTeam: { organizationId: 'uoa-org-1', teamId: 'uoa-team-9' } },
  ]) {
    storage.setItem('nessie.pendingExternalAuth', JSON.stringify({
      codeVerifier: 'verifier',
      providerId: 'uoa',
      state: 'state',
      ...tampered,
    }))
    assert.equal(readPendingExternalAuth(storage), null, JSON.stringify(tampered))
  }
})

test('account selection on retry preserves the exact team-recovery discriminant', async () => {
  const requested: URL[] = []
  await withMockFetch((async (input: RequestInfo | URL) => {
    requested.push(new URL(String(input)))
    return Response.json({ data: { authorizeUrl: 'https://idp.example.com/auth' } })
  }) as typeof fetch, async () => {
    const storage = memoryStorage()
    const targetTeam = { organizationId: 'uoa-org-1', teamId: 'uoa-team-9' }
    const input = { ...beginInput(storage), targetTeam, organizationId: targetTeam.organizationId,
      teamHint: targetTeam.teamId, returnPath: '/projects/source' }
    await beginExternalAuth(input)
    assert.equal(requested[0].searchParams.has('prompt'), false, 'healthy first entry keeps its direct provider path')
    clearPendingExternalAuthMatching(storage, readPendingExternalAuth(storage)!.state)
    await beginExternalAuth({ ...input, selectAccount: true })
    assert.equal(requested[1].searchParams.get('prompt'), 'select_account')
    assert.equal(requested[1].searchParams.get('teamHint'), targetTeam.teamId)
    assert.equal(requested[1].searchParams.get('organizationId'), targetTeam.organizationId)
    const pending = readPendingExternalAuth(storage)
    assert.deepEqual(pending?.targetTeam, targetTeam)
    assert.equal(pending?.addAccount, undefined, 'the account chooser cannot turn recovery into account creation')
    assert.equal(pending?.returnPath, '/projects/source')
  })
})

test('an authorize request failure clears only the intent it launched', async () => {
  const storage = memoryStorage()
  await withMockFetch(
    (async () => new Response('unavailable', { status: 503 })) as typeof fetch,
    async () => {
      await assert.rejects(beginExternalAuth(beginInput(storage)), /unavailable/)
    },
  )
  assert.equal(readPendingExternalAuth(storage), null)
})

test('a stale mismatched callback preserves the newer pending intent', async () => {
  const storage = memoryStorage()
  await withMockFetch(
    (async () => Response.json({ data: { authorizeUrl: 'https://idp.example.com/auth' } })) as typeof fetch,
    async () => {
      await beginExternalAuth({ ...beginInput(storage), teamHint: 'new-team' })
    },
  )
  const newer = readPendingExternalAuth(storage)
  assert.ok(newer)

  const claim = claimPendingExternalAuth(storage, 'stale-state')
  assert.equal(claim.kind, 'state-mismatch')
  assert.deepEqual(readPendingExternalAuth(storage), newer)

  const matching = claimPendingExternalAuth(storage, newer.state)
  assert.equal(matching.kind, 'claimed')
  assert.deepEqual(readPendingExternalAuth(storage), newer)
  clearPendingExternalAuthMatching(storage, newer.state)
  assert.equal(readPendingExternalAuth(storage), null)
})

test('concurrent begins reserve one exact flow before the first await', async () => {
  const storage = memoryStorage()
  await withMockFetch(
    (async () => Response.json({ data: { authorizeUrl: 'https://idp.example/auth' } })) as typeof fetch,
    async () => {
      const first = beginExternalAuth({ ...beginInput(storage), teamHint: 'team-a' })
      await assert.rejects(
        beginExternalAuth({ ...beginInput(storage), teamHint: 'team-b' }),
        /already in progress/,
      )
      const result = await first
      const pending = readPendingExternalAuth(storage)
      assert.equal(result.state, pending?.state)
      assert.equal(pending?.teamHint, 'team-a')
    },
  )
})

test('missing state fails closed by default and only claims when explicitly opted in', async () => {
  const storage = memoryStorage()
  await withMockFetch(
    (async () => Response.json({ data: { authorizeUrl: 'https://idp.example/auth' } })) as typeof fetch,
    async () => {
      const first = await beginExternalAuth({ ...beginInput(storage), teamHint: 'team-a' })
      assert.equal(claimPendingExternalAuth(storage, null).kind, 'state-mismatch')
      assert.equal(readPendingExternalAuth(storage)?.state, first.state)
      assert.equal(claimPendingExternalAuth(storage, null, { allowMissingState: true }).kind, 'claimed')
      await assert.rejects(beginExternalAuth(beginInput(storage)), /already in progress/)
      assert.equal(readPendingExternalAuth(storage)?.state, first.state)
      clearPendingExternalAuthMatching(storage, first.state)
      const second = await beginExternalAuth({ ...beginInput(storage), teamHint: 'team-b' })
      assert.notEqual(second.state, first.state)
    },
  )
})

test('an explicit restart replaces only the pending state the caller observed', async () => {
  const storage = memoryStorage()
  await withMockFetch(
    (async () => Response.json({ data: { authorizeUrl: 'https://idp.example/auth' } })) as typeof fetch,
    async () => {
      const first = await beginExternalAuth({ ...beginInput(storage), teamHint: 'team-a' })
      const second = await beginExternalAuth({
        ...beginInput(storage),
        replacePendingState: first.state,
        teamHint: 'team-b',
      })

      assert.notEqual(second.state, first.state)
      assert.equal(readPendingExternalAuth(storage)?.state, second.state)
      assert.equal(claimPendingExternalAuth(storage, first.state).kind, 'state-mismatch')
    },
  )
})

test('simultaneous restarts cannot erase the new flow with an old observed state', async () => {
  const storage = memoryStorage()
  await withMockFetch(
    (async () => Response.json({ data: { authorizeUrl: 'https://idp.example/auth' } })) as typeof fetch,
    async () => {
      const first = await beginExternalAuth(beginInput(storage))
      const observedState = first.state
      const restarted = beginExternalAuth({
        ...beginInput(storage),
        replacePendingState: observedState,
        teamHint: 'team-a',
      })

      await assert.rejects(
        beginExternalAuth({
          ...beginInput(storage),
          replacePendingState: observedState,
          teamHint: 'team-b',
        }),
        /already in progress/,
      )

      const result = await restarted
      assert.equal(readPendingExternalAuth(storage)?.state, result.state)
      assert.equal(readPendingExternalAuth(storage)?.teamHint, 'team-a')
    },
  )
})

test('completed callback replay cache survives adapter recreation and stays bounded', () => {
  const stored = memoryStorage()
  const first = createCompletedExternalAuthCallbackCache(stored)
  for (let index = 0; index < 17; index += 1) first.remember(`callback-${index}`)

  const recreatedAdapter: PkceStorage = {
    getItem: stored.getItem,
    removeItem: stored.removeItem,
    setItem: stored.setItem,
  }
  const recreated = createCompletedExternalAuthCallbackCache(recreatedAdapter)
  assert.equal(recreated.has('callback-0'), false)
  assert.equal(recreated.has('callback-1'), true)
  assert.equal(recreated.has('callback-16'), true)
})

test('completed callback replay cache discards malformed data without touching pending auth', async () => {
  const storage = memoryStorage()
  await withMockFetch(
    (async () => Response.json({ data: { authorizeUrl: 'https://idp.example/auth' } })) as typeof fetch,
    async () => beginExternalAuth(beginInput(storage)),
  )
  const pending = readPendingExternalAuth(storage)
  storage.setItem('nessie.completedExternalAuthCallbacks', JSON.stringify(['valid', 42]))

  const cache = createCompletedExternalAuthCallbackCache(storage)
  assert.equal(cache.has('valid'), false)
  assert.deepEqual(readPendingExternalAuth(storage), pending)
})

test('organization-scoped sign-in binds the exact organization to authorize and pending exchange', async () => {
  const requested: string[] = []
  await withMockFetch(async (url) => {
    requested.push(String(url))
    return Response.json({ data: { authorizeUrl: 'https://idp.example.com/auth' } })
  }, async () => {
    const storage = memoryStorage()
    await beginExternalAuth({ ...beginInput(storage), organizationId: 'org-acme' })
    assert.equal(new URL(requested[0]!).searchParams.get('organizationId'), 'org-acme')
    assert.equal(readPendingExternalAuth(storage)?.organizationId, 'org-acme')
    for (const organizationId of ['', 'other/org', 'x'.repeat(257)]) {
      await assert.rejects(beginExternalAuth({ ...beginInput(memoryStorage()), organizationId }))
    }
  })
})


test('launch source is bounded local state and never sent to the authorize endpoint', async () => {
  const storage = memoryStorage()
  const requests: URL[] = []
  await withMockFetch(async input => {
    requests.push(new URL(String(input)))
    return Response.json({ data: { authorizeUrl: 'https://idp.example.com/auth' } })
  }, async () => {
    await beginExternalAuth({ ...beginInput(storage), sourceUserId: 'account-a',
      targetTeam: { organizationId: 'org', teamId: 'team' } })
    assert.equal(readPendingExternalAuth(storage)?.sourceUserId, 'account-a')
    assert.equal(requests[0].searchParams.has('sourceUserId'), false)
    for (const sourceUserId of ['', 'x'.repeat(257), 'account\\evil']) {
      await assert.rejects(beginExternalAuth({ ...beginInput(memoryStorage()), sourceUserId,
        targetTeam: { organizationId: 'org', teamId: 'team' } }), /bounded account/)
    }
    await assert.rejects(beginExternalAuth({ ...beginInput(memoryStorage()), sourceUserId: 'account-a' }), /bounded account/)
    const pending = readPendingExternalAuth(storage)
    assert.ok(pending)
    storage.entries.set('nessie.pendingExternalAuth', JSON.stringify({ ...pending, sourceUserId: 42 }))
    assert.equal(readPendingExternalAuth(storage), null)
  })
})
