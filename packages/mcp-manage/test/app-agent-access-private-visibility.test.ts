import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { createAgentRecord } from '@nessie/team-admin'

import { listAgentsWithAppAccess } from '../src/apps/app-agent-access.js'
import { withSharedTeamFixture } from '../../team-admin/test/shared-team-postgres-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('private app visibility refuses invalid bindings and keeps four admitted reads owner-scoped', async () => {
  await withSharedTeamFixture(async (fixture) => {
    const { db, organization, people, teams } = fixture
    const ownerId = people[1]!.id
    const project = await fixture.run(0, 0, () => db.project.create({
      data: {
        name: `App access ${randomUUID()}`,
        organizationId: organization.id,
        teamId: teams[0]!.id,
        isolationState: 'active',
      },
      select: { id: true },
    }))
    const channel = await fixture.run(0, 1, () => db.channel.create({
      data: {
        label: 'Private agent attempted room',
        organizationId: organization.id,
        projectId: project.id,
        slug: `private-agent-attempt-${randomUUID()}`,
        teamId: teams[0]!.id,
        visibility: 'private',
        members: { create: { userId: ownerId } },
      },
      select: { id: true },
    }))
    const privateAgent = await fixture.run(0, 1, () => createAgentRecord(db, {
      name: 'Owner private agent',
      organizationId: organization.id,
      ownerUserId: ownerId,
      projectId: project.id,
      role: 'assistant',
      teamId: teams[0]!.id,
      visibility: 'private',
    }))
    const sharedAgent = await fixture.run(0, 1, () => createAgentRecord(db, {
      name: 'Shared helper',
      organizationId: organization.id,
      ownerUserId: ownerId,
      projectId: project.id,
      role: 'assistant',
      teamId: teams[0]!.id,
    }))

    // The serving database itself refuses the invalid historical shape. Do
    // not manufacture a private-agent/channel binding to make the read test
    // exercise a state current writes are forbidden to create.
    await assert.rejects(
      fixture.run(0, 1, () => db.agentBinding.create({
        data: { agentId: privateAgent.id, channelId: channel.id },
      })),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, 'P2004')
        return true
      },
    )
    assert.equal(await fixture.run(0, 0, () => db.agentBinding.count({
      where: { agentId: privateAgent.id },
    })), 0)

    const instanceId = randomUUID()
    const rows = [{
      description: 'Read a record',
      enabled: true,
      id: randomUUID(),
      inputSchema: { type: 'object', properties: {} },
      mcpInstanceId: instanceId,
      metadata: {},
      outputSchema: null,
      status: 'active',
      toolId: 'catalog:read',
      transportConfig: null,
    }]
    const instance = [{ id: instanceId, scopeId: organization.id, scopeType: 'organization' as const }]
    const read = async (team: 0 | 1, person: 0 | 1 | 2) => fixture.run(team, person, async () =>
      await listAgentsWithAppAccess(db, fixture.actor(person) as AuthorizedActionContext, instance, rows))

    // The app detail's four admitted reads use the same private visibility
    // fence as the agent list: the owner sees both, the org admin sees only
    // the shared agent, and valid callers in the other Team see neither.
    const ownerRead = await read(0, 1)
    assert.deepEqual(ownerRead.map((agent) => agent.agentId).sort(),
      [privateAgent.id, sharedAgent.id].sort())
    const adminRead = await read(0, 0)
    assert.deepEqual(adminRead.map((agent) => agent.agentId), [sharedAgent.id])
    const otherTeamRead = await read(1, 2)
    assert.deepEqual(otherTeamRead, [])
    const otherTeamAdminRead = await read(1, 0)
    assert.deepEqual(otherTeamAdminRead, [])
  })
})
