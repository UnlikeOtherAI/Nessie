import assert from 'node:assert/strict'
import test from 'node:test'

import { carriedAuthorityHolds, stampCarriedAuthority } from '@nessie/team-admin'

import {
  readScheduledTaskDisclosure, stampScheduledTaskKickoff,
} from '../control/scheduled-task-disclosure.js'
import { createConsumedSourceSink } from './execute/disclosure-basis.js'
import { runListScheduledTasksTool, runScheduleTaskTool } from './schedule-tools.js'
import { makeContext, makeFakePrisma } from './schedule-tools.fixture.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

/*
 * A scheduled task carries what its instructions were written from, and the
 * person it reads Clients as carries only the work they approved
 * (docs/standards/disclosure-boundaries.md → "Scheduled tasks";
 * docs/standards/clients-crm-records.md → "Reads").
 */

// The carried approval is a writer the readers release holds back (`NESSIE_CLIENTS_WRITERS`,
// docs/deployment/configuration.md), so this suite turns it on; node --test runs each file in its own process.
process.env['NESSIE_CLIENTS_WRITERS'] = 'on'

const ALICE_RECORDS = { scopeType: 'user', scopeId: 'alice' }
const HOME = { targetChannelId: 'channel-1', targetThreadId: 'thread-1' }

const run = (prisma: ReturnType<typeof makeFakePrisma>, live: boolean): BuiltinToolRuntimeContext => {
  const base = makeContext(prisma)
  const sources = createConsumedSourceSink()
  sources.add({ scopeType: 'team', scopeId: 'team-1' })
  sources.add(ALICE_RECORDS)
  sources.addPrivateConversationSource({ sourceAuthorUserId: 'user-1', sourceChannelId: 'channel-1' })
  if (live) sources.openRequestedReads({ userId: 'user-1', messageId: 'msg-1', scopeKeys: new Set() })
  return { ...base, consumedSources: sources, run: { ...base.run, interactive: live } } as BuiltinToolRuntimeContext
}

const createdConfig = (prisma: ReturnType<typeof makeFakePrisma>) =>
  (prisma.calls['agentTrigger.create']![0] as { data: { config: Record<string, unknown> } }).data.config

test('a task saves the basis and lineage it was written from, and its creator approves it only live', async () => {
  const live = makeFakePrisma()
  await runScheduleTaskTool(run(live, true), { instructions: 'Review Alice’s pipeline', schedule:
    { kind: 'interval', every_minutes: 60 } })
  const config = createdConfig(live)
  assert.deepEqual(readScheduledTaskDisclosure(config), {
    basis: [{ scopeType: 'team', scopeId: 'team-1' }, ALICE_RECORDS, { scopeType: 'channel', scopeId: 'channel-1' }],
    privateSources: [{ sourceAuthorUserId: 'user-1', sourceChannelId: 'channel-1' }],
  })
  assert.equal(carriedAuthorityHolds(config, 'user-1', HOME), true, 'the live creator approved this work')

  const unattended = makeFakePrisma()
  await runScheduleTaskTool(run(unattended, false), { instructions: 'Review Alice’s pipeline', schedule:
    { kind: 'interval', every_minutes: 60 } })
  assert.equal(carriedAuthorityHolds(createdConfig(unattended), 'user-1', HOME), false,
    'an unattended run approves nothing on its creator’s behalf')
})

test('an amendment adds its own sources, and one nobody approved stops carrying the creator', async () => {
  const approved = stampCarriedAuthority({ prompt: 'Post the pipeline', interval_minutes: 5, createdViaTool: true,
    createdByUserId: 'user-1', launchOrigin: { userId: 'user-1', teamId: 'team-1' },
    taskDisclosure: { basis: [{ scopeType: 'project', scopeId: 'p-1' }], privateSources: [] } }, 'user-1', HOME)
  const original = { id: 'trigger-1', name: 'Pipeline', enabled: true, status: 'active', type: 'interval',
    nextRunAt: new Date('2999-01-01T00:00:00Z'), config: approved, ...HOME }
  const prisma = makeFakePrisma({ findFirstTrigger: original })
  await runScheduleTaskTool(run(prisma, false), { id: 'trigger-1', instructions: 'Post Alice’s deal sizes' })
  const { data } = prisma.calls['agentTrigger.updateMany']![0] as { data: { config: Record<string, unknown> } }
  const saved = readScheduledTaskDisclosure(data.config)!
  assert.ok(saved.basis.some((scope) => scope.scopeType === 'project'), 'what the task carried stays')
  assert.ok(saved.basis.some((scope) => scope.scopeId === 'alice'), 'what this run read is added')
  assert.deepEqual(data.config['carriedAuthority'], approved['carriedAuthority'])
  assert.equal(carriedAuthorityHolds(data.config, 'user-1', HOME), false)

  const relisted = makeFakePrisma({ findManyTriggers: [{ ...original, config: data.config,
    targetChannel: { label: 'sales' } }] })
  const lister = { ...makeContext(relisted), consumedSources: createConsumedSourceSink() } as BuiltinToolRuntimeContext
  await runListScheduledTasksTool(lister)
  assert.ok(lister.consumedSources!.list().some((scope) => scope.scopeId === 'alice'),
    'reading the saved instructions back reads their sources too')
})

test('the fire stamps the saved basis and lineage on the kickoff; a malformed one never reads empty', async () => {
  const rows: Record<string, unknown[]> = {}
  const tx = {
    channel: { findMany: async () => [{ id: 'channel-1' }] },
    messageBasisScope: { createMany: async (args: { data: unknown[] }) => { rows.basis = args.data } },
    messageDisclosureSource: { createMany: async (args: { data: unknown[] }) => { rows.sources = args.data } },
  }
  await stampScheduledTaskKickoff(tx as never, { messageId: 'kickoff', organizationId: 'org-1', disclosure: {
    basis: [ALICE_RECORDS], privateSources: [{ sourceAuthorUserId: 'user-1', sourceChannelId: 'channel-1' }] } })
  assert.deepEqual(rows.basis, [{ messageId: 'kickoff', organizationId: 'org-1', ...ALICE_RECORDS }])
  assert.deepEqual(rows.sources, [{ messageId: 'kickoff', organizationId: 'org-1', sourceAuthorUserId: 'user-1',
    sourceChannelId: 'channel-1' }])
  assert.throws(() => readScheduledTaskDisclosure({ taskDisclosure: { basis: 'everyone' } }))
  assert.equal(readScheduledTaskDisclosure({ prompt: 'legacy' }), null)
})
