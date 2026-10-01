import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activateTeamContent, isCurrentTeamContent, readTeamContentContext, retireTeamContent,
  runInTeamContent, scopedContentStorageKey,
  scopedReadContentStorageKey,
} from '../src/lib/team-content-context'
import {
  drainTranscriptOutbox, pendingTranscripts, stashTranscript,
} from '../src/facades/voice/voice-usage-outbox'

const identity = { apiOrigin: 'https://api.example.test', userId: 'human', organizationId: 'org', teamId: 'A',
      sessionId: '22222222-2222-4222-8222-000000000009', scopeGeneration: '0' }

test('team boundary rejects delayed success, failure and same-team replay after A-B-A', async () => {
  activateTeamContent(identity)
  const original = readTeamContentContext()
  let resolve!: (value: string) => void
  let reject!: (error: Error) => void
  const success = runInTeamContent(original, () => new Promise<string>((done) => { resolve = done }))
  const failure = runInTeamContent(original, () => new Promise<string>((_, fail) => { reject = fail }))
  const successRejected = assert.rejects(success, { name: 'AbortError' })
  const failureRejected = assert.rejects(failure, { name: 'AbortError' })
  activateTeamContent({ ...identity, teamId: 'B' })
  assert.equal(original.signal.aborted, true)
  activateTeamContent(identity)
  assert.equal(isCurrentTeamContent(original), false)
  resolve('private A body')
  reject(new Error('private A error'))
  await Promise.all([successRejected, failureRejected])
})

test('same-team session or scope retirement drops held results and preserves the durable draft key', async () => {
  for (const change of [{ sessionId: '22222222-2222-4222-8222-000000000010' }, { scopeGeneration: '1' }]) {
    activateTeamContent(identity)
    const origin = readTeamContentContext()
    const draftKey = scopedContentStorageKey('draft:composer:same-room')
    const readKey = scopedReadContentStorageKey('cached:private-room')
    let resolve!: (value: string) => void
    let reject!: (error: Error) => void
    const success = runInTeamContent(origin, () => new Promise<string>((done) => { resolve = done }))
    const failure = runInTeamContent(origin, () => new Promise<string>((_, fail) => { reject = fail }))
    const successes = assert.rejects(success, { name: 'AbortError' })
    const failures = assert.rejects(failure, { name: 'AbortError' })
    activateTeamContent({ ...identity, ...change })
    assert.equal(origin.signal.aborted, true)
    assert.equal(scopedContentStorageKey('draft:composer:same-room'), draftKey)
    assert.notEqual(scopedReadContentStorageKey('cached:private-room'), readKey)
    resolve('old session private body')
    reject(new Error('old session private error'))
    await Promise.all([successes, failures])
  }
  retireTeamContent()
})

test('durable keys survive a return but differ by API, human, organization and real team', () => {
  activateTeamContent(identity)
  const key = scopedContentStorageKey('draft:channel:same-id')
  for (const patch of [
    { apiOrigin: 'https://another.example.test' }, { userId: 'other' }, { organizationId: 'other' }, { teamId: 'B' },
  ]) {
    activateTeamContent({ ...identity, ...patch })
    assert.notEqual(scopedContentStorageKey('draft:channel:same-id'), key)
  }
  activateTeamContent(identity)
  assert.equal(scopedContentStorageKey('draft:channel:same-id'), key)
  const stable = readTeamContentContext()
  activateTeamContent(identity)
  assert.equal(readTeamContentContext(), stable, 'token renewal must not discard drafts')
  retireTeamContent()
  assert.equal(scopedContentStorageKey('draft:channel:same-id'), null)
})

test('voice retirement preserves A transcript without replaying it through B; legacy remains held', async () => {
  const values = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  } } })
  try {
    const entry = { voiceSessionId: 'call-A', lines: [{ speaker: 'user' as const, text: 'A private', atMs: 1 }], durationMs: 10 }
    values.set('nessie.voice.transcript-outbox', JSON.stringify([entry]))
    activateTeamContent(identity)
    assert.deepEqual(pendingTranscripts(), [], 'never adopt legacy unowned transcript')
    const origin = readTeamContentContext()
    activateTeamContent({ ...identity, teamId: 'B' })
    stashTranscript(entry, origin)
    assert.deepEqual(pendingTranscripts(), [])
    let sends = 0
    await drainTranscriptOutbox({ send: async () => { sends += 1 } }, origin)
    assert.equal(sends, 0)
    activateTeamContent(identity)
    assert.deepEqual(pendingTranscripts(), [entry])
    await drainTranscriptOutbox({ send: async () => { sends += 1 } })
    assert.equal(sends, 1)
    assert.deepEqual(pendingTranscripts(), [])
    assert.ok(values.has('nessie.voice.transcript-outbox'))
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('late optimistic rollback and invalidation retain A client after B is mounted', async () => {
  const { createTeamQueryState } = await import('../src/providers/team-query-state')
  activateTeamContent(identity)
  const a = createTeamQueryState()
  const key = ['channels']
  a.client.setQueryData(key, 'A private')
  let reject!: (error: Error) => void
  const mutation = a.client.getMutationCache().build(a.client, {
    mutationFn: () => new Promise<void>((_, fail) => { reject = fail }),
    onError: () => { a.client.setQueryData(key, 'A rollback') },
    onSettled: () => { void a.client.invalidateQueries({ queryKey: key }) },
  })
  const pending = mutation.execute(undefined)
  const failed = assert.rejects(pending, /late failure/)
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  activateTeamContent({ ...identity, teamId: 'B' })
  a.client.clear()
  const b = createTeamQueryState()
  b.client.setQueryData(key, 'B private')
  reject(new Error('late failure'))
  await failed
  assert.equal(a.client.getQueryData(key), 'A rollback')
  assert.equal(b.client.getQueryData(key), 'B private')
  assert.equal(b.client.getQueryState(key)?.isInvalidated, false)
  a.client.clear()
  b.client.clear()
  retireTeamContent()
})

test('a redirect waiting for motion cannot replay A route state in B on an unchanged URL', async () => {
  const { deferredRedirect } = await import('../src/navigation/redirect')
  const { beginStackTransition } = await import('../src/navigation/transition-state')
  activateTeamContent(identity)
  const finish = beginStackTransition()
  const destinations: unknown[] = []
  deferredRedirect((to: unknown) => { destinations.push(to) }, 'same-url', () => 'same-url', '/channels/private-A', {
    state: { title: 'A private' },
  })
  activateTeamContent({ ...identity, teamId: 'B' })
  finish()
  await Promise.resolve()
  assert.deepEqual(destinations, [])
  retireTeamContent()
})


test('late custom mutation callbacks cannot toast, navigate or settle into the replacement team', async () => {
  const { guardContentMutationCallbacks } = await import('../src/providers/useContentMutation')
  const { QueryClient } = await import('@tanstack/react-query')
  activateTeamContent(identity)
  const context = readTeamContentContext()
  const client = new QueryClient()
  const effects: string[] = []
  let reject!: (error: Error) => void
  const callbacks = guardContentMutationCallbacks(context, {
    onError: () => { effects.push('toast A error') },
    onSettled: () => { effects.push('navigate A destination') },
    onSuccess: () => { effects.push('paint A result') },
  })
  const mutation = client.getMutationCache().build(client, {
    mutationFn: () => new Promise<void>((_, fail) => { reject = fail }),
    ...callbacks,
  })
  const pending = assert.rejects(mutation.execute(undefined), /private A/)
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  activateTeamContent({ ...identity, teamId: 'B' })
  activateTeamContent(identity)
  reject(new Error('private A'))
  await pending
  assert.deepEqual(effects, [])
  client.clear()
  retireTeamContent()
})
