import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { AgentPageSchema, AgentRecordSchema } from '@nessie/schemas'
import { seedAgentPage } from '../src/facades/agents/page-cache'
import { CompositeRefusalError } from '../src/facades/composite-cache'
import { agentKeys } from '../src/facades/agents/keys'
import { agentMailboxKeys } from '../src/facades/agent-mailbox/keys'
import { agentStoreKeys } from '../src/facades/agent-store/keys'
import { deniedReadFamilies, projectCachedRead, retireDeniedRead } from '../src/providers/read-cache-policy'

const id = '74000000-0000-4000-8000-000000000001'
const team = '74000000-0000-4000-8000-000000000002'
const time = '2026-11-16T23:00:00.000Z'
const record = AgentRecordSchema.parse({ id, teamId: team, name: 'Agent', role: 'assistant', status: 'idle',
  visibility: 'team', lastActivityAt: time, channelIds: [], todosEnabled: true, createdAt: time, updatedAt: time })
const answer = AgentPageSchema.parse({ record,
  documents: { space: null }, attention: { mailboxSuspended: null, stoppedSchedules: null, failedRuns: 0 },
  status: { agentId: id, status: 'idle', since: time, activeSubAgents: [], lastActivityAt: time },
  availability: { availability: 'offline', reason: 'unconfigured', revision: 0, serverTime: time, validUntil: time },
  publicationStanding: { publishable: false, notPublishableReason: 'not_yours_to_edit', audiences: [],
    listing: null, openVersion: null, origin: null },
  funding: { current: null, version: null, canRevoke: false, options: [] },
  refusals: { mailbox: { status: 404, code: 'NOT_FOUND', message: 'Mailbox not found.' } },
})

test('one page response seeds every existing resource key, including exact member refusals', () => {
  const cache = new QueryClient()
  try {
    seedAgentPage(cache, answer, 'generation')
    for (const [key, expected] of [
      [agentKeys.detail(id, 'generation'), answer.record], [agentKeys.documents(id), answer.documents],
      [agentKeys.attention(id), answer.attention], [agentKeys.status(id), answer.status],
      [agentKeys.availability(id, 'generation'), answer.availability],
      [agentKeys.publishStanding(id, 'generation'), answer.publicationStanding],
      [agentKeys.funding(id, team, 'generation'), answer.funding],
    ] as const) assert.deepEqual(cache.getQueryData(key), expected)
    assert.equal(cache.getQueryState(agentStoreKeys.publication(id)), undefined, 'publication waits for its section')
    const mailbox = cache.getQueryState(agentMailboxKeys.mailbox(id))
    assert.equal(mailbox?.status, 'error')
    assert.ok(mailbox?.error instanceof CompositeRefusalError)
    assert.equal(mailbox.error.status, 404)
    assert.equal(mailbox.error.code, 'NOT_FOUND')
    assert.equal(mailbox.error.message, 'Mailbox not found.')
    assert.equal(cache.getQueryData(agentKeys.detail(id, 'other-generation')), undefined)
    assert.ok(cache.getQueryData(agentKeys.live(id, 'generation')), 'no live request on mount')
  } finally { cache.clear() }
})

test('a composite cannot omit, or both answer and refuse, any optional member', () => {
  assert.equal(AgentPageSchema.safeParse({ ...answer, attention: undefined }).success, false)
  assert.equal(AgentPageSchema.safeParse({ ...answer,
    refusals: { ...answer.refusals, attention: { status: 403, code: 'FORBIDDEN', message: 'Forbidden' } },
  }).success, false)
})

test('page and live refusals keep the existing retirement boundary and receipts never persist', () => {
  assert.deepEqual(deniedReadFamilies(agentKeys.page(id, 'generation')), [[agentKeys.all[0], id]])
  assert.deepEqual(deniedReadFamilies(agentKeys.live(id, 'generation')), [[agentKeys.all[0], id, 'live']])
  assert.equal(projectCachedRead(agentKeys.page(id, 'generation'), true), undefined)
})

test('an optional bootstrap refusal does not refetch the required record; later refusals still recheck it', () => {
  const cache = new QueryClient()
  try {
    const page = cache.getQueryCache().build(cache, { queryKey: agentKeys.page(id, 'generation') })
    page.setState({ fetchStatus: 'fetching' })
    assert.deepEqual(retireDeniedRead(cache, agentKeys.status(id)), { families: [], revisions: [] })
    page.setState({ fetchStatus: 'idle' })
    assert.deepEqual(retireDeniedRead(cache, agentKeys.status(id)), {
      families: [], revisions: [], recheck: [[agentKeys.all[0], id, 'detail']],
    })
  } finally { cache.clear() }
})
