import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'
import { isAgentModelFailure } from '@nessie/schemas'

import { noteAgentModelFailure, noteAgentModelWorks } from '../src/agent-model-health.js'

/**
 * An agent whose AI model stops answering tells its owner once until it works
 * again, and never a teammate
 * (docs/standards/capability-health-alerts.md → "An agent's AI model").
 */

test('only a failure a person has to repair says the model does not answer', () => {
  for (const reason of [
    'billing', 'auth_permanent', 'model_not_found', 'provider_connection_unavailable',
    'local_cli_signed_out', 'local_cli_not_installed', 'local_cli_unsupported',
    'local_cli_incomplete', 'local_configuration', 'local_endpoint_protocol',
  ]) {
    assert.equal(isAgentModelFailure(reason), true, reason)
  }
  // The team's own credits are billing's to tell; transient, self-rebound, stopped, or per-turn errors do not count.
  for (const reason of [
    'credits_exhausted', 'rate_limit', 'timeout', 'unknown', 'local_cli_changed', 'local_cli_stopped',
    'local_connection_lost', 'local_context_overflow', 'local_endpoint_unavailable', 'local_inference',
  ]) {
    assert.equal(isAgentModelFailure(reason), false, reason)
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the owner hears once per outage, a teammate never, and a run that ends well clears it', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `agent-model-health-${randomUUID()}` } })
  const [owner, teammate] = await Promise.all(['owner', 'teammate'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${randomUUID()}@test.local` } })))
  assert.ok(owner && teammate)
  try {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Work' } })
    const [team, otherTeam] = await Promise.all(['Work', 'Other'].map((name) =>
      prisma.team.create({ data: { projectId: project.id, name } })))
    assert.ok(team && otherTeam)
    for (const person of [owner, teammate]) {
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'member' } })
      await prisma.teamMember.create({ data: { teamId: team.id, userId: person.id } })
    }
    const agent = (name: string, ownerUserId: string | null) => prisma.agent.create({
      data: { name, organizationId: org.id, teamId: team.id, ownerUserId } })
    const lead = await agent('Lead', owner.id)
    const visible = (userId: string, teamId = team.id) => prisma.userAlert.findMany({
      where: visibleUserAlertWhere({ organizationId: org.id, userId, teamId }), orderBy: { createdAt: 'asc' } })
    const fail = (agentId: string, reason = 'billing', toldUserId: string | null = null) =>
      noteAgentModelFailure(prisma, { agentId, reason, toldUserId })

    // A failure that passes by itself changes nothing.
    await fail(lead.id, 'rate_limit')
    assert.equal((await visible(owner.id)).length, 0)

    // Several runs fail at the same moment, then one more in another way: one row.
    await Promise.all([fail(lead.id), fail(lead.id), fail(lead.id)])
    await fail(lead.id, 'auth')
    const first = await visible(owner.id)
    assert.equal(first.length, 1)
    assert.equal(first[0]?.kind, 'agent_model_health')
    assert.equal(first[0]?.actorAgentId, lead.id)
    assert.equal(first[0]?.eventKey, `agent-model-health:${lead.id}:1`)
    assert.deepEqual(first[0]?.metadata, { reason: 'billing' })
    assert.equal((await visible(teammate.id)).length, 0)
    assert.equal((await visible(owner.id, otherTeam.id)).length, 0)

    // The next run that ends well clears it, and the next outage shows its own row alone, read or unread.
    await noteAgentModelWorks(prisma, lead.id)
    assert.equal((await visible(owner.id)).length, 0)
    await fail(lead.id, 'model_not_found')
    const again = await visible(owner.id)
    assert.deepEqual(again.map((row) => [row.eventKey, row.readAt]), [[`agent-model-health:${lead.id}:2`, null]])

    // Runs in other threads recover and fail at the same moment: an outage that stands always has its unread row.
    for (let round = 0; round < 25; round += 1) {
      await Promise.all([noteAgentModelWorks(prisma, lead.id), fail(lead.id), noteAgentModelWorks(prisma, lead.id),
        fail(lead.id, 'auth')])
      const now = await prisma.agent.findUniqueOrThrow({ where: { id: lead.id } })
      const rows = await prisma.userAlert.findMany({ where: { actorAgentId: lead.id } })
      assert.deepEqual(rows.map((row) => [row.eventKey, row.readAt]),
        now.modelHealthReason ? [[`agent-model-health:${lead.id}:${now.modelHealthRevision}`, null]] : [])
      if (!now.modelHealthReason) await fail(lead.id)
    }

    // It follows the agent: a new owner did not get this row, and the old one no longer sees it.
    await prisma.agent.update({ where: { id: lead.id }, data: { ownerUserId: teammate.id } })
    assert.equal((await visible(owner.id)).length, 0)

    // The owner whose own chat just showed the failure is not told twice; somebody else's chat is not the owner's.
    const helper = await agent('Helper', owner.id)
    await fail(helper.id, 'billing', owner.id)
    assert.equal((await visible(owner.id)).length, 0)
    const second = await agent('Second', owner.id)
    await fail(second.id, 'billing', teammate.id)
    assert.equal((await visible(owner.id)).length, 1)

    // Nobody owns it, so nobody is rung; the state is still kept.
    const unowned = await agent('Unowned', null)
    await fail(unowned.id)
    assert.equal(await prisma.userAlert.count({ where: { actorAgentId: unowned.id } }), 0)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: unowned.id } })).modelHealthReason, 'billing')

    // A team agent bound to its owner's local Codex CLI alerts once when Codex stops answering and clears on recovery.
    const executor = await prisma.executor.create({
      data: {
        organizationId: org.id, scopeKind: 'private', pairingOwnerUserId: owner.id,
        pairingTeamId: team.id, label: 'dictator.lan', status: 'online',
      },
    })
    const host = await prisma.localInferenceHost.create({
      data: {
        organizationId: org.id, custodianUserId: owner.id, displayLabel: 'dictator.lan',
        transport: 'executor', executorId: executor.id, role: 'local_cli', cliEngine: 'codex',
        lastSeenAt: new Date(), inventoryObservedAt: new Date(), inventory: [],
      },
    })
    const localBound = await prisma.agent.create({
      data: { name: 'CTO', organizationId: org.id, teamId: team.id, ownerUserId: owner.id, visibility: 'team' },
    })
    const binding = await prisma.agentLocalInferenceBinding.create({
      data: {
        organizationId: org.id, agentId: localBound.id, hostId: host.id, modelName: 'cli:codex',
        manifestDigest: 'a'.repeat(64), numCtx: 100_000, policyVersion: 0, status: 'active',
        capabilitySnapshot: { ownPlanForTeam: true, uoaTeamGrant: randomUUID() },
        agentEditRevision: localBound.updatedAt, preparedEditorUserId: owner.id,
        preparedEditorTokenVersion: owner.tokenVersion,
      },
    })
    await prisma.agent.update({
      where: { id: localBound.id },
      data: { provider: 'local/ollama', model: 'cli:codex', localInferenceBindingId: binding.id },
    })
    await fail(localBound.id, 'local_cli_stopped')
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: localBound.id } })).modelHealthReason, null)
    await fail(localBound.id, 'local_cli_incomplete')
    await fail(localBound.id, 'local_cli_signed_out')
    const localAlerts = (await visible(owner.id)).filter((row) => row.actorAgentId === localBound.id)
    assert.equal(localAlerts.length, 1)
    assert.equal(localAlerts[0]?.eventKey, `agent-model-health:${localBound.id}:1`)
    assert.deepEqual(localAlerts[0]?.metadata, { reason: 'local_cli_incomplete' })
    await noteAgentModelWorks(prisma, localBound.id)
    assert.equal((await visible(owner.id)).filter((row) => row.actorAgentId === localBound.id).length, 0)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: localBound.id } })).modelHealthReason, null)
  } finally {
    await prisma.agent.updateMany({ where: { organizationId: org.id }, data: { localInferenceBindingId: null } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: org.id } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId: org.id } })
    await prisma.executor.deleteMany({ where: { organizationId: org.id } })
    await prisma.agent.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } }).catch(() => undefined)
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, teammate.id] } } })
    await prisma.$disconnect()
  }
})
