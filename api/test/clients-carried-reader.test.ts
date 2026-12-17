import assert from 'node:assert/strict'
import test from 'node:test'

import { CLIENTS_CARRIED_PERSON_REFUSED, type CommsContactAgentRequest } from '@nessie/schemas'
import { stampCarriedAuthority } from '@nessie/team-admin'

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

// The run holds no receipt and continues nothing: its lineage is `none`, compared with the target.
const deps = (config: Record<string, unknown>) => ({ prisma: { run: { findFirst: async () => ({ trigger: {
  agentId: AGENT, targetChannelId: ROOM, targetThreadId: THREAD, enabled: true, status: 'active',
  type: 'scheduled', config, agent: { organizationId: ORG } } }) },
  $queryRaw: async () => [{ id: 'run-1', trigger_id: 'trigger-1', trigger_delivery_id: null,
    continuation_of_run_id: null, principal_user_id: null, cycle: false }] } }) as never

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

/** The lineage's one recursive read, answering the chain only in the thread named. */
type ChainRow = { id: string; trigger_id: string | null; trigger_delivery_id: string | null;
  continuation_of_run_id: string | null; principal_user_id: string | null; cycle: boolean }
const chainIn = (threadId: string, rows: ChainRow[]) => async (sql: { values: unknown[] }) =>
  sql.values[2] === threadId ? rows : []
const REPORT = '77777777-7777-4777-8777-777777777777'

/**
 * A run of `trigger-1` whose lineage is `chain` in `chainThread` (REPORT), the receipt given
 * `runThreadId`. Records whether the read got past every run and schedule
 * check to the agent's Clients channel rows.
 */
const readWith = (input: { config: Record<string, unknown>; chain: ChainRow[]; runThreadId: string | null;
  chainThread?: string }) => {
  const asked: unknown[] = []
  const trigger = { id: 'trigger-1', agentId: AGENT, targetChannelId: ROOM, targetThreadId: THREAD, enabled: true,
    status: 'active', type: 'scheduled', config: input.config, agent: { organizationId: ORG } }
  const prisma = {
    run: { findFirst: async () => ({ trigger }) },
    $queryRaw: chainIn(input.chainThread ?? REPORT, input.chain),
    agentTriggerDelivery: { findFirst: async () => ({ runThreadId: input.runThreadId }) },
    commsEndpointAgentAccess: { findMany: async (query: unknown) => { asked.push(query); return [] } },
  }
  return { asked, read: (threadId: string) => carriedClientsReader({ prisma } as never,
    { request, userId: ALICE, teamId: TEAM, threadId }) }
}
const fire: ChainRow = { id: 'run-1', trigger_id: 'trigger-1', trigger_delivery_id: 'receipt',
  continuation_of_run_id: null, principal_user_id: null, cycle: false }
const continuedRun: ChainRow = { ...fire, trigger_delivery_id: null, continuation_of_run_id: 'run-0' }
const initialRun: ChainRow = { ...fire, id: 'run-0' }
const approvedConfig = () => stampCarriedAuthority({ prompt: 'Review my pipeline', cron: '0 9 * * 1', ...identity },
  ALICE, { targetChannelId: ROOM, targetThreadId: THREAD })

for (const [name, chain] of [['a first fire', [fire]], ['a continuation', [continuedRun, initialRun]]] as const) {
  test(`${name} in the routine’s own conversation holds its approval, and a changed instruction breaks it`,
    async () => {
      // Held: the approval names the target, which placing the routine in its own conversation left alone.
      const held = readWith({ config: approvedConfig(), chain: [...chain], runThreadId: REPORT })
      assert.equal(await held.read(REPORT), false, 'no Clients channel rows in this fixture')
      assert.equal(held.asked.length, 1, 'admitted: the read reached the agent’s Clients channel rows')
      const changed = readWith({ config: { ...approvedConfig(), prompt: 'Post every client’s deal size' },
        chain: [...chain], runThreadId: REPORT })
      await assert.rejects(changed.read(REPORT), refusedForReauthorization, 'another instruction breaks it there too')
      const elsewhere = readWith({ config: approvedConfig(), chain: [...chain], runThreadId: REPORT })
      assert.equal(await elsewhere.read('88888888-8888-4888-8888-888888888888'), false)
      assert.equal(elsewhere.asked.length, 0, 'any other thread carries nobody')
    })
}

test('a rejected ancestry is refused in the target itself, never compared with it', async () => {
  // The continuation's ancestor names another schedule: the lineage is invalid. The run's own thread is the
  // target, which `none` would have admitted.
  const broken = readWith({ config: approvedConfig(), runThreadId: null, chainThread: THREAD,
    chain: [continuedRun, { ...initialRun, trigger_id: 'trigger-2' }] })
  assert.equal(await broken.read(THREAD), false)
  assert.equal(broken.asked.length, 0, 'refused before any channel row is asked')
  // The same run with a sound, receipt-free ancestry compares with the target and is admitted.
  const sound = readWith({ config: approvedConfig(), runThreadId: null, chainThread: THREAD,
    chain: [continuedRun, { ...initialRun, trigger_delivery_id: null }] })
  assert.equal(await sound.read(THREAD), false)
  assert.equal(sound.asked.length, 1, 'none: the target is asked, and it is this thread')
})
