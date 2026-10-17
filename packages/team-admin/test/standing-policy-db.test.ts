import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  confirmExecutorAccessChange,
  ExecutorError,
  prepareExecutorAccessChange,
  rejectExecutorAccessChange,
  standingPolicyTermsDigest,
} from '@nessie/executor-manage'
import { AgentCardSpecSchema, AuthorizedActionContextSchema } from '@nessie/schemas'

import { applyExecutorAccessChangeEffects, applyRejectedExecutorAccessChangeEffects } from '../src/executor-access-change-effects.js'
import { StandingPolicyRefusal } from '../src/standing-policy-trigger.js'
import { deleteAgentTrigger, updateAgentTrigger } from '../src/trigger-lifecycle.js'
import { createLocalPrincipals } from './local-principal-fixture.js'
import { seedStandingPolicyWorld, testPrisma, type StandingPolicyWorld } from './standing-policy-fixture.js'

/**
 * Standing machine access against Postgres (docs/standards/ticket-work.md;
 * docs/plans/2026-09-23-ticket-driven-agents/machine-access.md): prepared only
 * by the trigger's author for machines that qualify, each other machine
 * refused with its reason; one confirmation applying every machine's
 * assignment, grant and tool enablement and the policy atomically; every
 * pinned field's edit suspending it and a lowered limit not; a descriptor
 * review suspending it; a disable or delete ending it; a re-confirmation
 * requeueing the tickets that waited; and an audit row for each.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const withWorld = async (run: (world: StandingPolicyWorld, prisma: PrismaClient) => Promise<void>): Promise<void> => {
  const prisma = testPrisma()
  const world = await seedStandingPolicyWorld(prisma)
  try {
    await run(world, prisma)
  } finally {
    try { await world.cleanup() } finally { await prisma.$disconnect() }
  }
}

const refusal = async (promise: Promise<unknown>): Promise<StandingPolicyRefusal> => {
  try {
    await promise
  } catch (error) {
    assert.ok(error instanceof StandingPolicyRefusal, `expected a refusal, got ${String(error)}`)
    return error
  }
  throw new Error('expected the prepare to be refused')
}

const policyOf = (prisma: PrismaClient, id: string) => prisma.executorStandingPolicy.findUniqueOrThrow({
  where: { id }, include: { executors: { orderBy: { position: 'asc' } } },
})

const auditActions = async (prisma: PrismaClient, policyId: string): Promise<string[]> =>
  (await prisma.auditLog.findMany({
    where: { resourceId: policyId, resourceType: 'executor_standing_policy' },
    orderBy: { createdAt: 'asc' },
    select: { action: true },
  })).map((row) => row.action)

/** A live policy on these machines. */
const confirmed = async (world: StandingPolicyWorld, executorIds: string[], extra: Record<string, unknown> = {}) => {
  const prepared = await world.prepare({ executorIds, ...extra })
  await world.confirm(prepared)
  return prepared.policyId
}

dbTest('only the trigger\'s author may prepare, and a stranger to the organisation finds no trigger', async () => {
  await withWorld(async (world, prisma) => {
    const minis = await world.machine()
    const byColleague = await refusal(world.prepare({ executorIds: [minis] }, world.contextFor(world.colleagueId)))
    assert.match(byColleague.message, /Only Ondrej, who set this trigger up, can set up machine access for it/)
    assert.match(byColleague.message, /Ask Ondrej to set it up/)
    // Not even an organisation owner stands in for the author.
    await refusal(world.prepare({ executorIds: [minis] }, world.contextFor(world.ownerId)))
    const otherOrganization = await prisma.organization.create({ data: { name: `other-${randomUUID()}` } })
    try {
      await createLocalPrincipals(prisma, otherOrganization.id, [world.strangerId])
      const otherProject = await prisma.project.create({
        data: { name: 'Other project', organizationId: otherOrganization.id },
      })
      const otherTeam = await prisma.team.create({
        data: { name: 'Other team', projectId: otherProject.id },
      })
      await prisma.organizationMember.create({ data: {
        organizationId: otherOrganization.id, role: 'member', userId: world.strangerId,
      } })
      await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: world.strangerId } })
      await prisma.projectMember.create({ data: {
        projectId: otherProject.id, role: 'member', userId: world.strangerId,
      } })
      const elsewhere = await refusal(world.prepare({ executorIds: [minis] },
        AuthorizedActionContextSchema.parse({
          actionContext: { requestId: randomUUID() },
          actor: { actorId: world.strangerId, actorType: 'user' },
          tenant: { organizationId: otherOrganization.id, teamId: otherTeam.id },
        })))
      assert.equal(elsewhere.message, 'Trigger not found.')
    } finally {
      await prisma.organization.delete({ where: { id: otherOrganization.id } })
    }
    assert.equal(await prisma.executorStandingPolicy.count({ where: { triggerId: world.triggerId } }), 0)
  })
})

dbTest('each machine that cannot take the work is refused with its reason, and nothing is prepared', async () => {
  await withWorld(async (world, prisma) => {
    const good = await world.machine({ label: 'Minis' })
    const cases: Array<[string, RegExp, Promise<string>]> = [
      ['not_private', /Shared is shared with the whole organisation/, world.machine({ label: 'Shared', scope: 'organization' })],
      ['paired_by_someone_else', /Theirs was paired by someone else/,
        world.machine({ label: 'Theirs', pairedBy: world.colleagueId })],
      ['no_reviewed_coding_sessions', /Bare has no reviewed coding-sessions bridge/,
        world.machine({ codingSessions: null, label: 'Bare' })],
      ['offline', /Asleep is offline/, world.machine({ label: 'Asleep', status: 'offline' })],
      ['older_executor', /Old's executor is too old/, world.machine({
        codingSessions: {
          agents: ['claude'], allowedToolCount: 0, configDigest: `sha256:${'b'.repeat(64)}`, environmentNames: [],
          permissionMode: { claude: 'acceptEdits' }, rootNames: ['nessie'], serverName: 'coding-sessions',
        },
        label: 'Old',
      })],
      ['no_turn_budget', /Codexy offers only Codex, which has no per-turn spending limit/, world.machine({
        codingSessions: {
          agents: ['codex'], allowedToolCount: 0, configDigest: `sha256:${'b'.repeat(64)}`, environmentNames: [],
          maxBudgetUsd: { codex: null }, maxLiveSessionsPerOwner: 3, mergeCommands: [], unaskedCommands: 'listed',
          permissionMode: { codex: 'fullAuto' }, rootNames: ['nessie'], serverName: 'coding-sessions',
        },
        label: 'Codexy',
      })],
      ['turn_budget_above_ticket', /Claude Code on Spendy may spend \$50 a turn, more than the \$20 a ticket may spend/,
        world.machine({
          codingSessions: {
            agents: ['claude'], allowedToolCount: 0, configDigest: `sha256:${'b'.repeat(64)}`, environmentNames: [],
            maxBudgetUsd: { claude: 50 }, maxLiveSessionsPerOwner: 3, mergeCommands: [], unaskedCommands: 'listed',
            permissionMode: { claude: 'acceptEdits' }, rootNames: ['nessie'], serverName: 'coding-sessions',
          },
          label: 'Spendy',
        })],
    ]
    for (const [reason, sentence, pending] of cases) {
      const refused = await refusal(world.prepare({ executorIds: [good, await pending] }))
      assert.match(refused.message, /Not every machine you named can take this trigger's work/)
      assert.match(refused.message, sentence)
      assert.deepEqual(refused.machines.map((machine) => machine.reason), [reason])
    }
    const roots = await refusal(world.prepare({ allowedRootNames: ['elsewhere'], executorIds: [good] }))
    assert.match(roots.message, /Minis has no coding root named elsewhere \(it has nessie, web\)/)
    assert.equal(await prisma.executorStandingPolicy.count({ where: { triggerId: world.triggerId } }), 0)
    assert.equal(await prisma.executorContinuation.count({ where: { executorId: good } }), 0)
  })
})

dbTest('a bypass-mode Claude Code needs the separate option ticked', async () => {
  await withWorld(async (world) => {
    const yolo = await world.machine({
      codingSessions: {
        agents: ['claude'], allowedToolCount: 0, configDigest: `sha256:${'d'.repeat(64)}`, environmentNames: [],
        maxBudgetUsd: { claude: 5 }, maxLiveSessionsPerOwner: 3,
        mergeCommands: ['git push', 'gh pr create', 'gh pr checks', 'gh pr merge'], unaskedCommands: 'any',
        permissionMode: { claude: 'bypassPermissions' }, rootNames: ['nessie'], serverName: 'coding-sessions',
      },
      label: 'Yolo',
    })
    const refused = await refusal(world.prepare({ executorIds: [yolo] }))
    assert.deepEqual(refused.machines.map((machine) => machine.reason), ['bypass_not_allowed'])
    assert.match(refused.message, /Let the coding agent run any command without asking\./)
    const prepared = await world.prepare({ allowAnyCommand: true, executorIds: [yolo] })
    const card = AgentCardSpecSchema.parse(prepared.card)
    assert.match(JSON.stringify(card.blocks), /Claude Code may run any command without asking on Yolo: you chose/)
  })
})

dbTest('one confirmation applies each machine\'s assignment, grant and tools and the policy, and pins what it showed', async () => {
  await withWorld(async (world, prisma) => {
    const [minis, studio] = [await world.machine({ label: 'Minis' }), await world.machine({
      codingSessions: {
        agents: ['claude'], allowedToolCount: 1, configDigest: `sha256:${'e'.repeat(64)}`, environmentNames: [],
        maxBudgetUsd: { claude: 4 }, maxLiveSessionsPerOwner: 2, mergeCommands: ['git push'], unaskedCommands: 'listed',
        permissionMode: { claude: 'acceptEdits' }, rootNames: ['nessie'], serverName: 'coding-sessions',
      },
      label: 'Studio',
    })]
    const prepared = await world.prepare({ executorIds: [minis, studio], limits: { ticketUsd: 10 } })
    const preparing = await policyOf(prisma, prepared.policyId)
    assert.equal(preparing.status, 'preparing')
    assert.equal(preparing.triggerDigest, standingPolicyTermsDigest(preparing.pinnedTerms as never))
    assert.deepEqual(preparing.executors.map((row) => [row.executorId, row.position, row.descriptorConfigDigest]), [
      [minis, 0, `sha256:${'a'.repeat(64)}`], [studio, 1, `sha256:${'e'.repeat(64)}`],
    ])
    // Roots left out: the roots the machines share.
    assert.deepEqual((preparing.hostProfile as { allowedRootNames: string[] }).allowedRootNames, ['nessie'])

    // The card says it in plain words.
    const card = AgentCardSpecSchema.parse(prepared.card)
    const text = JSON.stringify(card)
    assert.equal(card.title, 'Let CTO use Minis and Studio')
    assert.ok(text.includes('The agent may drive Claude Code sessions on these machines; it gets no other program '
      + 'on them.'), 'the card says the policy reaches coding sessions alone')
    assert.ok(text.includes('Anyone who can edit this board — 3 people today, and anyone added to the project '
      + 'later — can make Claude run commands on these machines as you, with your git and coding-agent login.'))
    // The agent it pins, and that editing it pauses this access.
    assert.match(text, /"label":"Agent","value":"CTO"/)
    assert.match(text, /Editing CTO — its instructions, model, tools or connectors — pauses this access until you /)
    assert.match(text, /"label":"Quiet wake","value":"After 30 minutes with nothing happening"/)
    assert.doesNotMatch(text, /"label":"Mirrored board"/, 'shown only when the trigger lets a mirror wake work')
    assert.doesNotMatch(text, /"label":"On confirm"/, 'no ticket waits for this access yet')
    assert.match(text, /Project members, organisation owners and people on the ticket see what the work does/)
    assert.match(text, /merged under your GitHub identity/)
    assert.match(text, /"label":"Starts work in","value":"In progress"/)
    assert.match(text, /"label":"Board","value":"Engineering"/)
    assert.match(text, /Claude Code, at most \$5 a turn on Minis and \$4 a turn on Studio/)
    assert.match(text, /\*\*Studio:\*\* This machine cannot merge; tickets will stop at an open pull request\./)
    assert.doesNotMatch(text, /\*\*Minis:\*\* This machine cannot merge/)
    assert.match(text, /At most 4 hours, \$10 and 30 wakes/)
    assert.match(text, /At most 20 tickets started and \$60 spent/)
    // The instructions, word for word, escaped so they render as written.
    const fold = card.blocks.find((block) => block.type === 'details')
    const literal = fold?.type === 'details'
      ? fold.blocks.map((block) => (block.type === 'text' ? block.markdown : '')).join('\n').replace(/\\(.)/g, '$1')
      : ''
    assert.match(literal, /Read the ticket and comment that you picked it up\./)
    assert.equal(card.actions[0]?.key, 'review')

    const result = await world.confirm(prepared)
    assert.equal(result.executorId, minis)
    const live = await policyOf(prisma, prepared.policyId)
    assert.equal(live.status, 'live')
    // Pinned again with the executor tools the confirmation itself turned on: the digest still covers what it holds.
    assert.equal(live.triggerDigest, standingPolicyTermsDigest(live.pinnedTerms as never))
    assert.ok(live.confirmedAt)
    assert.deepEqual(live.authorOrigin, {
      organizationId: world.organizationId, teamId: world.teamId, userId: world.authorId,
    })
    for (const executorId of [minis, studio]) {
      const assignment = await prisma.executorPrivateAssignment.findFirst({
        where: { agentId: world.agentId, executorId, principalKind: 'agent' },
      })
      assert.equal(assignment?.role, 'use', 'the agent is on the machine\'s roster')
      const grants = await prisma.executorAgentOperationGrant.findMany({
        where: { agentId: world.agentId, executorId, state: 'allowed' },
        select: { operationKey: true },
      })
      assert.deepEqual(grants.map((grant) => grant.operationKey).sort(), ['mcp.call', 'mcp.tools'])
    }
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: world.agentId }, select: { toolPolicy: true } })
    const logical = await prisma.toolRegistryEntry.findMany({
      where: { organizationId: world.organizationId, toolId: { in: ['executor.mcp.tools', 'executor.mcp.call'] } },
      select: { id: true },
    })
    assert.equal(logical.length, 2)
    for (const entry of logical) {
      assert.equal((agent.toolPolicy as Record<string, unknown>)[entry.id], true, 'the executor tools are enabled')
    }
    assert.deepEqual(await auditActions(prisma, prepared.policyId), ['executor.policy.prepared', 'executor.policy.confirmed'])
    const confirmedRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'executor.policy.confirmed', resourceId: prepared.policyId },
    })
    const metadata = confirmedRow.metadata as { pool: unknown[]; triggerDigest: string; limits: { ticketUsd: number } }
    assert.equal(metadata.pool.length, 2)
    assert.equal(metadata.triggerDigest, live.triggerDigest)
    assert.equal(metadata.limits.ticketUsd, 10)
  })
})

dbTest('a failure part-way through the confirmation writes none of it', async () => {
  await withWorld(async (world, prisma) => {
    const [minis, studio] = [await world.machine(), await world.machine()]
    const prepared = await world.prepare({ executorIds: [minis, studio] })
    // The tool policy is the last effect per machine: an agent the author can
    // no longer see fails there, after the first machine's assignment and
    // grant were written.
    await prisma.agent.update({ where: { id: world.agentId }, data: { ownerUserId: world.colleagueId, visibility: 'private' } })
    await assert.rejects(world.confirm(prepared), /not an editable tool-policy target/)
    assert.equal(await prisma.executorPrivateAssignment.count({ where: { agentId: world.agentId } }), 0)
    assert.equal(await prisma.executorAgentOperationGrant.count({ where: { agentId: world.agentId } }), 0)
    assert.equal((await policyOf(prisma, prepared.policyId)).status, 'preparing')
    const continuation = await prisma.executorContinuation.findUniqueOrThrow({ where: { id: prepared.accessChangeId } })
    assert.equal(continuation.status, 'pending', 'the claim rolled back with the rest')
    await prisma.agent.update({ where: { id: world.agentId }, data: { ownerUserId: world.authorId, visibility: 'team' } })
    await world.confirm(prepared)
    assert.equal((await policyOf(prisma, prepared.policyId)).status, 'live')
  })
})

dbTest('a confirmation that goes without its service, or without fresh verification, confirms nothing', async () => {
  await withWorld(async (world, prisma) => {
    const minis = await world.machine()
    const prepared = await world.prepare({ executorIds: [minis] })
    await assert.rejects(confirmExecutorAccessChange(prisma, world.authorContext, {
      accessChangeId: prepared.accessChangeId, confirmationToken: prepared.confirmationToken,
      freshVerificationSatisfied: true,
    }), (error: unknown) => error instanceof ExecutorError && error.code === 'EXECUTOR_ACCESS_CHANGE_STALE')
    await assert.rejects(confirmExecutorAccessChange(prisma, world.authorContext, {
      accessChangeId: prepared.accessChangeId, confirmationToken: prepared.confirmationToken,
      freshVerificationSatisfied: false,
    }, (tx, change, authorizationRead) => applyExecutorAccessChangeEffects(tx, authorizationRead, {
      actorContext: world.authorContext, change: change.change, executorId: change.executorId,
      ledgerSigningConfigured: false,
    })), (error: unknown) => error instanceof ExecutorError && error.code === 'EXECUTOR_FRESH_VERIFICATION_REQUIRED')
    // The generic door never prepares one: only the trigger's does, after checking it.
    await assert.rejects(
      prepareExecutorAccessChange(prisma, world.authorContext, { change: { kind: 'standing_policy' } as never, executorId: minis }),
      /Prepare machine access from its trigger/,
    )
    assert.equal((await policyOf(prisma, prepared.policyId)).status, 'preparing')
  })
})

dbTest('a trigger changed after the card was prepared refuses the confirmation', async () => {
  await withWorld(async (world, prisma) => {
    const minis = await world.machine()
    const prepared = await world.prepare({ executorIds: [minis] })
    await updateAgentTrigger(prisma, { organizationId: world.organizationId, triggerId: world.triggerId }, {
      config: { instructions: { general: 'Something else entirely.' } },
    })
    await assert.rejects(world.confirm(prepared), /The trigger or its agent changed after this was prepared/)
    assert.equal((await policyOf(prisma, prepared.policyId)).status, 'preparing')
  })
})

dbTest('editing a workflow does not revive an ended legacy machine policy', async () => {
  await withWorld(async (world, prisma) => {
    const machine = await world.machine()
    const policyId = await confirmed(world, [machine])
    await prisma.executorStandingPolicy.update({
      where: { id: policyId }, data: { status: 'ended', endedAt: new Date(), endedReason: 'replaced' },
    })
    const taskId = await world.task('Keep existing Computers access')
    const work = await world.work({ executorId: null, policyId: null, status: 'active', taskId })
    const updated = await updateAgentTrigger(prisma, {
      organizationId: world.organizationId, triggerId: world.triggerId,
    }, { config: { instructions: { general: 'Vyber dostupný počítač. Zkus to za půl hodiny, když žádný není.' } } })
    assert.equal(updated?.machineAccess, undefined)
    assert.equal((await policyOf(prisma, policyId)).status, 'ended')
    assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'active')
    assert.equal(await prisma.executorPrivateAssignment.count({
      where: { agentId: world.agentId, executorId: machine },
    }), 1)
    assert.equal(await prisma.executorCodingSessionCloseRequest.count({ where: { executorId: machine } }), 0)
  })
})

dbTest('a descriptor review that changes a pool machine\'s digest suspends machine access', async () => {
  await withWorld(async (world, prisma) => {
    const minis = await world.machine()
    const policyId = await confirmed(world, [minis])
    await world.proposeRevision(minis, 2, `sha256:${'f'.repeat(64)}`)
    const review = await prepareExecutorAccessChange(prisma, world.authorContext, {
      change: { kind: 'descriptor_review', revision: 2, status: 'active' }, executorId: minis,
    })
    await world.confirm(review)
    const policy = await policyOf(prisma, policyId)
    assert.deepEqual([policy.status, policy.suspendedReason], ['suspended', 'descriptor_changed'])
    const suspended = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'executor.policy.suspended', resourceId: policyId },
    })
    assert.deepEqual(suspended.metadata, {
      executorId: minis, paused: 0, reason: 'descriptor_changed', revision: 2, reviewStatus: 'active',
      triggerId: world.triggerId,
    })
  })
})

dbTest('disabling the trigger ends machine access and its work; deleting one ends it too', async () => {
  await withWorld(async (world, prisma) => {
    const minis = await world.machine()
    const policyId = await confirmed(world, [minis])
    const taskId = await world.task('In flight')
    const sessionId = randomUUID()
    const record = await world.work({ executorId: minis, policyId, sessionIds: [sessionId], status: 'active', taskId })
    await updateAgentTrigger(prisma, { organizationId: world.organizationId, triggerId: world.triggerId }, {
      enabled: false,
    }, { actor: { userId: world.ownerId } })
    const policy = await policyOf(prisma, policyId)
    assert.deepEqual([policy.status, policy.endedReason, policy.endedByUserId], ['ended', 'trigger_disabled', world.ownerId])
    const ended = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: record.id } })
    assert.deepEqual([ended.status, ended.endedReason], ['cancelled', 'trigger_disabled'])
    const close = await prisma.executorCodingSessionCloseRequest.findFirstOrThrow({ where: { sessionId } })
    assert.equal(close.reason, 'trigger_changed')
    const endedRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'executor.policy.ended', resourceId: policyId },
    })
    assert.equal((endedRow.metadata as { reason: string }).reason, 'trigger_disabled')
    assert.equal(endedRow.actorId, world.ownerId)

    // Switched back on, it holds nothing until its author confirms again; then deleting it ends that.
    await updateAgentTrigger(prisma, { organizationId: world.organizationId, triggerId: world.triggerId }, {
      enabled: true,
    })
    const again = await confirmed(world, [minis])
    assert.equal(await deleteAgentTrigger(prisma, { organizationId: world.organizationId, triggerId: world.triggerId },
      { actor: { userId: world.authorId } }), true)
    const deleted = await policyOf(prisma, again)
    assert.deepEqual([deleted.status, deleted.endedReason, deleted.triggerId], ['ended', 'trigger_deleted', null])
  })
})

dbTest('a new prepare replaces the card still out, and a rejected card ends its policy', async () => {
  await withWorld(async (world, prisma) => {
    const minis = await world.machine()
    const first = await world.prepare({ executorIds: [minis] })
    const second = await world.prepare({ executorIds: [minis] })
    const replaced = await policyOf(prisma, first.policyId)
    assert.deepEqual([replaced.status, replaced.endedReason], ['ended', 'replaced'])
    assert.equal((await prisma.executorContinuation.findUniqueOrThrow({ where: { id: first.accessChangeId } })).status,
      'expired')
    await assert.rejects(world.confirm(first), /no longer pending/)
    await rejectExecutorAccessChange(prisma, world.authorContext, {
      accessChangeId: second.accessChangeId, confirmationToken: second.confirmationToken,
    }, (tx, rejected) => applyRejectedExecutorAccessChangeEffects(tx, {
      actorContext: world.authorContext, change: rejected.change,
    }))
    const rejected = await policyOf(prisma, second.policyId)
    assert.deepEqual([rejected.status, rejected.endedReason, rejected.endedByUserId], ['ended', 'person', world.authorId])
    assert.deepEqual(await auditActions(prisma, second.policyId), ['executor.policy.prepared', 'executor.policy.ended'])
  })
})
