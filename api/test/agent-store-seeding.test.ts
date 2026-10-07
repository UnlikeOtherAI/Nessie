import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

import { AuthorizedActionContextSchema } from '@nessie/schemas'

import type { RouteDeps } from '../src/routes/types.js'
import { seedAgentStoreMemories } from '../src/services/agent-store-seeding.js'

const installer = randomUUID()
const organization = randomUUID()
const team = randomUUID()

const actor = AuthorizedActionContextSchema.parse({
  actionContext: { requestId: 'request' }, actor: { actorId: installer, actorType: 'user' },
  tenant: { organizationId: organization, teamId: team },
})
const harness = (options: {
  included?: boolean; private?: boolean; missing?: boolean; homeMissing?: boolean; filed?: string[]
} = {}) => {
  const captures: Record<string, unknown>[] = []
  const where: unknown[] = []
  const deps = {
    messageMemoryCaptureConfig: null,
    prisma: {
      agentListingInstall: { findFirst: async () => options.missing ? null : {
        includeLearned: options.included ?? true, listingId: 'listing', versionId: 'version',
      } },
      agent: { findFirst: async () => ({ visibility: options.private ? 'private' : 'team' }) },
      channel: { findFirst: async (query: unknown) => {
        where.push(query)
        return options.homeMissing ? null : { id: 'private-home' }
      } },
      agentListingItem: { findMany: async () => [
        { id: 'one', preparedText: 'Check the total.', memoryKind: 'procedure' },
        { id: 'two', preparedText: 'Check the total.', memoryKind: 'experience' },
      ] },
      thought: { findMany: async (query: unknown) => {
        where.push(query)
        return (options.filed ?? []).map((itemId) => ({ metadata: { store: { itemId } } }))
      } },
    },
    thoughtService: { capture: async (capture: Record<string, unknown>) => { captures.push(capture) } },
  } as unknown as Pick<RouteDeps, 'prisma' | 'thoughtService' | 'messageMemoryCaptureConfig'>
  return { captures, deps, where }
}

test('installer omission stays omitted on explicit retry', async () => {
  const fixture = harness({ included: false })
  await seedAgentStoreMemories(fixture.deps, actor, 'agent')
  assert.equal(fixture.captures.length, 0)
})

test('load rest skips already filed and forgotten items, preserving publication attribution', async () => {
  const fixture = harness({ filed: ['one'] })
  await seedAgentStoreMemories(fixture.deps, actor, 'agent')
  assert.equal(fixture.captures.length, 1)
  const capture = fixture.captures[0]
  assert.ok(capture)
  assert.equal(capture['ownerId'], 'agent')
  assert.equal(capture['privateToAgentId'], 'agent')
  assert.equal(capture['audienceType'], 'team')
  assert.equal(capture['audienceId'], team)
  assert.equal(capture['memoryType'], 'episodic')
  assert.equal(capture['skipExtraction'], true)
  assert.deepEqual(capture['metadata'], {
    kind: 'experience', memory_origin: 'agent_store_install',
    store: { listingId: 'listing', versionId: 'version', itemId: 'two' },
    remember_admission: 'pending', remember_agent_id: 'agent', remember_asker_id: installer,
  })
  assert.equal(JSON.stringify(fixture.where).includes('deletedAt'), false)
})

test('private memory lives in the new home and a missing installer record refuses', async () => {
  const fixture = harness({ private: true })
  await seedAgentStoreMemories(fixture.deps, actor, 'agent')
  assert.equal(fixture.captures[0]?.['audienceId'], 'private-home')
  assert.equal(fixture.captures[0]?.['channelId'], 'private-home')
  assert.equal(fixture.captures[0]?.['visibility'], 'channel')
  assert.deepEqual(fixture.where[0], {
    select: { id: true },
    where: { dmKey: `agent:${organization}:${installer}:agent`, deletedAt: null,
      organizationId: organization, teamId: team, type: 'dm', visibility: 'private' },
  })
  const missingHome = harness({ private: true, homeMissing: true })
  await seedAgentStoreMemories(missingHome.deps, actor, 'agent')
  assert.equal(missingHome.captures.length, 0, 'a missing private home never broadens memory audience')
  const denied = harness({ missing: true })
  await assert.rejects(seedAgentStoreMemories(denied.deps, actor, 'agent'), { code: 'AGENT_NOT_FOUND' })
  assert.equal(denied.captures.length, 0)
})
