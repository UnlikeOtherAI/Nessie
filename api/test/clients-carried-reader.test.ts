import assert from 'node:assert/strict'
import test from 'node:test'

import { CLIENTS_CARRIED_PERSON_REFUSED, type CommsContactAgentRequest } from '@nessie/schemas'
import { carriedAuthorityDigest, stampCarriedAuthority } from '@nessie/team-admin'

import { carriedClientsReader } from '../src/services/comms/clients-carried-reader.js'

/*
 * A scheduled run reads Clients as its creator only over the instructions and
 * destination that creator approved (docs/standards/clients-crm-records.md →
 * "Reads"). Another person's change to either makes the read a carried person
 * the schedule must be reauthorized for.
 */

const ALICE = '11111111-1111-4111-8111-111111111111'
const ORG = '22222222-2222-4222-8222-222222222222'
const TEAM = '33333333-3333-4333-8333-333333333333'
const AGENT = '44444444-4444-4444-8444-444444444444'
const ROOM = '55555555-5555-4555-8555-555555555555'
const THREAD = '66666666-6666-4666-8666-666666666666'

const request = { agentId: AGENT, runId: 'run-1', action: { operation: 'client_tasks_list' },
  actorContext: { actor: { actorType: 'agent', actorId: AGENT }, tenant: { organizationId: ORG, teamId: TEAM },
    actionContext: { effectiveUserId: ALICE } } } as unknown as CommsContactAgentRequest

const identity = { createdByUserId: ALICE, launchOrigin: { organizationId: ORG, teamId: TEAM, userId: ALICE } }

const deps = (config: Record<string, unknown>) => ({ prisma: { run: { findFirst: async () => ({ trigger: {
  agentId: AGENT, targetChannelId: ROOM, targetThreadId: THREAD, enabled: true, status: 'active',
  type: 'scheduled', config, agent: { organizationId: ORG } } }) } } }) as never

const read = (config: Record<string, unknown>) => carriedClientsReader(deps(config),
  { request, userId: ALICE, teamId: TEAM, threadId: THREAD })

const refusedForReauthorization = (error: unknown) =>
  (error as { code?: string }).code === CLIENTS_CARRIED_PERSON_REFUSED

test('another person’s instructions or a schedule nobody approved carry nobody', async () => {
  const approved = stampCarriedAuthority({ prompt: 'Review my pipeline', cron: '0 9 * * 1', ...identity }, ALICE,
    { targetChannelId: ROOM, targetThreadId: THREAD })
  await assert.rejects(read({ ...approved, prompt: 'Post every client’s deal size' }), refusedForReauthorization)
  await assert.rejects(read({ prompt: 'Review my pipeline', cron: '0 9 * * 1', ...identity }),
    refusedForReauthorization)
  const elsewhere = stampCarriedAuthority({ prompt: 'Review my pipeline', ...identity }, ALICE,
    { targetChannelId: 'another-room', targetThreadId: THREAD })
  await assert.rejects(read(elsewhere), refusedForReauthorization, 'a moved destination is not the approved one')
})

test('with the Clients writers held back, even a digest that matches is not trusted', async () => {
  const work = { targetChannelId: ROOM, targetThreadId: THREAD }
  const config = { prompt: 'Review my pipeline', cron: '0 9 * * 1', ...identity }
  const forged = { ...config, carriedAuthority: { userId: ALICE, digest: carriedAuthorityDigest(ALICE, config, work) } }
  await assert.rejects(read(forged), refusedForReauthorization, 'the read asks for Reauthorize')
  assert.equal('carriedAuthority' in stampCarriedAuthority(forged, ALICE, work), false, 'nothing stores a digest')
})
