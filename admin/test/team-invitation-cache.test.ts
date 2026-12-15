import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { alertKeys } from '../src/facades/alerts/keys.js'
import { createReadQueryCache, READ_CACHE_KEY } from '../src/lib/read-query-cache.js'
import { projectCachedRead } from '../src/providers/read-cache-policy.js'
import { createApiClient } from '../src/lib/api-client.js'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'

const metadata = { inviteId: 'invite-one', organizationId: 'inviting-org', teamId: 'inviting-team',
  teamName: 'Copied team', orgName: 'Copied organisation', invitedBy: 'Copied inviter' }
const named = [{ id: 'alert-one', kind: 'team_invitation', metadata }]
const current = [{ ...named[0], metadata: { ...metadata, teamName: null, orgName: null, invitedBy: null } }]
const key = alertKeys.list(6, false)
const updatedAt = 1_800_000_000_000

test('invitation labels never serialize or hydrate over a current canonical-null alert', () => {
  const values = new Map<string, string>()
  const storage = { getItem: (entry: string) => values.get(entry) ?? null,
    setItem: (entry: string, value: string) => { values.set(entry, value) },
    removeItem: (entry: string) => { values.delete(entry) } }
  const client = new QueryClient()
  const cache = createReadQueryCache({ queryClient: client, project: projectCachedRead,
    storage: () => storage, now: () => updatedAt })
  client.setQueryData(key, named, { updatedAt })
  cache.activate('recipient-a'); cache.flush()
  assert(!storage.getItem(READ_CACHE_KEY)?.includes('Copied team'))
  cache.stop()
  storage.setItem(READ_CACHE_KEY, JSON.stringify({ version: 1, scope: 'recipient-b', entries: [
    { key, data: named, updatedAt },
  ] }))
  client.clear()
  client.setQueryData(key, current, { updatedAt })
  const restored = createReadQueryCache({ queryClient: client, project: projectCachedRead,
    storage: () => storage, now: () => updatedAt })
  restored.activate('recipient-b')
  assert.equal(client.getQueryData(key), current)
  // Activation admits hydration; the normal snapshot writer owns disk replacement.
  restored.flush()
  assert(!storage.getItem(READ_CACHE_KEY)?.includes('Copied inviter'))
  assert.equal(client.getQueryData(key), current)
  restored.stop(); client.clear()
})

test('the real scoped API client refuses a late prior-recipient invitation read before returning display', async () => {
  const previousFetch = globalThis.fetch
  let respond!: (response: Response) => void
  const reply = new Promise<Response>((done) => { respond = done })
  try {
    activateTeamContent({ apiOrigin: 'https://nessie.example.test', userId: 'recipient-a',
      organizationId: 'current-org', teamId: 'current-team' })
    globalThis.fetch = async () => reply
    const late = createApiClient('recipient-a-token').get('/api/v1/messaging/alerts?limit=6')
    activateTeamContent({ apiOrigin: 'https://nessie.example.test', userId: 'recipient-b',
      organizationId: 'current-org', teamId: 'current-team' })
    respond(new Response(JSON.stringify({ data: named }), { headers: { 'content-type': 'application/json' } }))
    await assert.rejects(late, (error: unknown) => error instanceof DOMException && error.name === 'AbortError')
    globalThis.fetch = async () => new Response(JSON.stringify({ data: current }), {
      headers: { 'content-type': 'application/json' },
    })
    assert.deepEqual(await createApiClient('recipient-b-token').get('/api/v1/messaging/alerts?limit=6'), current)
  } finally { globalThis.fetch = previousFetch; retireTeamContent() }
})
