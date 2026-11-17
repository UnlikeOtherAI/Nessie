import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { readOwnPersonalAssistantTriggerHolder } from '../src/email-trigger-sources.js'

const id = '74000000-0000-4000-8000-000000000041'
const other = '74000000-0000-4000-8000-000000000042'
const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: id, actorType: 'user', roles: ['owner'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'pa-page-holder' } })
const live = { kind: 'local' as const, organizationId: id, userId: id }
const facts = { agentId: id, organizationId: id, userId: id, teamId: id,
  personalAssistant: true, eligible: true, localActive: true, teamExists: true, joined: true }

test('prepared PA attention retains the author and local team checks without rereading them', async () => {
  // The joined page context already read this ordinary local team's exact PA and membership facts.
  const prisma = new Proxy({}, { get: (_target, key) => assert.fail(`unexpected repeat: ${String(key)}`) }) as PrismaClient
  assert.deepEqual(await readOwnPersonalAssistantTriggerHolder(prisma, actor, id, live, facts),
    { authorUserId: id, teamId: id })
  for (const flag of ['personalAssistant', 'eligible', 'localActive', 'teamExists', 'joined'] as const) {
    assert.equal(await readOwnPersonalAssistantTriggerHolder(prisma, actor, id, live,
      { ...facts, [flag]: false }), null, flag)
  }
})

test('a PA holder snapshot for a different requester or resource is not reused', async () => {
  for (const mismatch of [{ agentId: other }, { organizationId: other }, { userId: other }, { teamId: other }]) {
    let checked = 0
    // The canonical fallback finds no PA; no stale snapshot may manufacture an author.
    const prisma = { agent: { count: async () => { checked++; return 0 } } } as unknown as PrismaClient
    assert.equal(await readOwnPersonalAssistantTriggerHolder(prisma, actor, id, live,
      { ...facts, ...mismatch }), null)
    assert.equal(checked, 1)
  }
})
