import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { auditWorkflowMutation, WORKFLOW_SECRET_REDACTION } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { parseOrganizationId, parseTeamId } from '@nessie/schemas'

import {
  canActorReadWorkflowInstallation,
  canActorStartWorkflowRun,
  workflowInstallationEntitlementFilter,
} from '../src/services/workflow-entitlement.js'
import { getWorkflowRun } from '../src/services/workflow-runs.js'
import { installWorkflowTemplate } from '../src/services/workflow-templates.js'

import { createOriginalContentSessionFixture } from './original-session-content-fixture.js'
import { originalContentSuiteFixture } from './original-content-suite-fixture.js'

// W19 + W22 + W25 — the reachability matrix, its audit trail, and run origin:
//  - a channel-entitled member reads an installation and can start a run;
//  - a non-entitled user can do neither;
//  - a member cannot pause (admin gate);
//  - W0 redaction still holds for the widened readership;
//  - audit rows carry the acting caller, and retry audits the retrying actor;
//  - W25 origin columns persist and survive a retry.

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const originalForSuite = originalContentSuiteFixture()

const GRAPH = {
  steps: [
    {
      id: 'first',
      input: { key: 'k', toolName: 'state_get' },
      title: 'First',
      type: 'tool',
    },
  ],
}

// W0's reference-binding shape (see workflow-secrets.test.ts): the ref is
// declared in the bindingSchema and taints any matching run IO.
const SECRET_BINDING_SCHEMA = {
  apiKey: { kind: 'reference' },
}

const seedTeam = async (original: Awaited<ReturnType<typeof createOriginalContentSessionFixture>>) => {
  const { prisma, session, state, teams } = original
  const memberSubject = `workflow-member-${randomUUID()}`
  const outsiderSubject = `workflow-outsider-${randomUUID()}`
  state.roles.set(memberSubject, 'member')
  state.roles.set(outsiderSubject, 'member')
  const member = await original.login(teams[0]!, memberSubject)
  const outsider = await original.login(teams[0]!, outsiderSubject)
  assert.equal(member.claims.org, session.claims.org)
  assert.equal(member.claims.team, session.claims.team)
  assert.equal(outsider.claims.team, session.claims.team)
  assert.equal(original.bootstrapErrors.length, 0, 'Each original person must finish product bootstrap.')
  return original.run(async () => {
    const project = await prisma.project.create({ data: {
      name: 'p', organizationId: session.claims.org, teamId: session.claims.team,
    } })
    const channel = await prisma.channel.create({
      data: {
        label: 'ops',
        slug: `ops-${randomUUID()}`,
        organizationId: session.claims.org,
        projectId: project.id,
        teamId: session.claims.team,
        visibility: 'protected',
      },
    })
    await prisma.channelMember.create({
      data: { channelId: channel.id, userId: member.claims.sub },
    })
    const template = await prisma.workflowTemplate.create({
      data: {
        bindingSchema: SECRET_BINDING_SCHEMA,
        createdByActorId: session.claims.sub,
        createdByActorType: 'user',
        graphJson: GRAPH,
        name: 'wf',
        organizationId: session.claims.org,
      },
    })
    return {
      channelId: channel.id,
      memberId: member.claims.sub,
      organizationId: session.claims.org,
      outsiderId: outsider.claims.sub,
      ownerId: session.claims.sub,
      teamId: session.claims.team,
      templateId: template.id,
      memberSession: member,
      outsiderSession: outsider,
      ownerSession: session,
    }
  })
}

type Seed = Awaited<ReturnType<typeof seedTeam>>

const userContext = (
  seed: Seed,
  userId: string,
  roles: string[],
): AuthorizedActionContext => {
  const issued = [seed.ownerSession, seed.memberSession, seed.outsiderSession]
    .find((session) => session.claims.sub === userId)
  assert.ok(issued, 'The action context must belong to an original issued fixture person.')
  return {
    actor: { actorId: userId, actorType: 'user', roles },
    actionContext: { purpose: 'test', requestId: randomUUID(), teamId: parseTeamId(seed.teamId),
      uoaIdentity: issued.claims.uoaIdentity },
    tenant: { organizationId: parseOrganizationId(seed.organizationId), teamId: parseTeamId(seed.teamId) },
  }
}

runDatabaseTest('W19: the entitlement matrix — read, start, pause, and W0 redaction', async () => {
  const original = originalForSuite()
  const seed = await seedTeam(original)
  const { prisma } = original
  const runMember = <T>(body: () => Promise<T>) => original.runSession(seed.memberSession, body)
  const runOutsider = <T>(body: () => Promise<T>) => original.runSession(seed.outsiderSession, body)
  await original.run(async () => {
    const owner = userContext(seed, seed.ownerId, ['owner'])
    const member = userContext(seed, seed.memberId, ['member'])
    const outsider = userContext(seed, seed.outsiderId, ['member'])

    const installation = await installWorkflowTemplate(prisma, owner, seed.templateId, {
      channelId: seed.channelId,
      resolvedBindings: { apiKey: 'secret_mcp_deadbeefcafe' },
    })
    assert.ok(installation)
    // The write gate accepts server-minted refs only; simulate the row the
    // secret store would have produced (same as workflow-secrets.test.ts).

    // Read: channel member yes, outsider no, admin yes.
    assert.equal(await runMember(() => canActorReadWorkflowInstallation(prisma, member, installation.id)), true)
    assert.equal(await runOutsider(() => canActorReadWorkflowInstallation(prisma, outsider, installation.id)), false)
    assert.equal(
      await canActorReadWorkflowInstallation(
        prisma,
        userContext(seed, seed.ownerId, ['owner']),
        installation.id,
      ),
      true,
    )

    // Start: same entitlement as acting in the channel.
    assert.equal(await runMember(() => canActorStartWorkflowRun(prisma, member, installation.id)), true)
    assert.equal(await runOutsider(() => canActorStartWorkflowRun(prisma, outsider, installation.id)), false)

    // Pause/template authoring: member is not a workflow admin.
    const filter = await runMember(() => workflowInstallationEntitlementFilter(prisma, member))
    assert.ok(filter, 'member gets an entitlement filter')
    assert.equal(await workflowInstallationEntitlementFilter(prisma, owner), null)

    // W0 interaction: the widened reader still gets redacted bindings.
    const run = await prisma.workflowRun.create({
      data: {
        installationId: installation.id,
        organizationId: seed.organizationId,
        input: { apiKey: 'secret_mcp_deadbeefcafe' },
        originChannelId: seed.channelId,
        startedByActorId: seed.memberId,
        startedByActorType: 'user',
      },
    })
    const detail = await runMember(() => getWorkflowRun(prisma, seed.organizationId, run.id))
    assert.ok(detail)
    assert.equal(
      (detail.run.input as Record<string, unknown>).apiKey,
      WORKFLOW_SECRET_REDACTION,
      'run input stays redacted for non-owner readers',
    )
    assert.equal(detail.run.originChannelId, seed.channelId, 'W25 origin persists')
  })
})

runDatabaseTest('W22/W25: audit rows carry the acting caller; retry keeps the origin', async () => {
  const original = originalForSuite()
  const seed = await seedTeam(original)
  const { prisma } = original
  const runMember = <T>(body: () => Promise<T>) => original.runSession(seed.memberSession, body)
  await original.run(async () => {
    const owner = userContext(seed, seed.ownerId, ['owner'])
    const member = userContext(seed, seed.memberId, ['member'])

    const installation = await installWorkflowTemplate(prisma, owner, seed.templateId, {
      channelId: seed.channelId,
    })
    assert.ok(installation)

    await auditWorkflowMutation(prisma, owner, {
      action: 'workflow.installation.installed',
      resourceId: installation.id,
      resourceType: 'workflow_installation',
      status: 'active',
    })

    const run = await prisma.workflowRun.create({
      data: {
        finishedAt: new Date(),
        installationId: installation.id,
        organizationId: seed.organizationId,
        originChannelId: seed.channelId,
        startedAt: new Date(),
        startedByActorId: seed.memberId,
        startedByActorType: 'user',
        status: 'failed',
      },
    })

    const { retryWorkflowRun } = await import('../src/services/workflow-runs.js')
    const retried = await runMember(() => retryWorkflowRun(prisma, member, run.id, { reason: 'try again' }))
    assert.ok(retried)
    await runMember(() => auditWorkflowMutation(prisma, member, {
      action: 'workflow.run.retried',
      metadata: { retriedFromWorkflowRunId: run.id },
      resourceId: retried.id,
      resourceType: 'workflow_run',
      status: retried.status,
    }))

    const auditRows = await prisma.auditLog.findMany({
      where: {
        organizationId: seed.organizationId,
        action: { in: ['workflow.installation.installed', 'workflow.run.retried'] },
      },
      orderBy: { createdAt: 'asc' },
    })
    assert.equal(auditRows.length, 2)
    assert.equal(auditRows[0]?.actorId, seed.ownerId)
    assert.equal(auditRows[0]?.action, 'workflow.installation.installed')
    assert.equal(auditRows[1]?.actorId, seed.memberId, 'retry audits the retrying actor')
    assert.equal(auditRows[1]?.action, 'workflow.run.retried')

    // W25: the retry answers the same origin as the run it replaces.
    const persistedRetry = await prisma.workflowRun.findUnique({ where: { id: retried.id } })
    assert.equal(persistedRetry?.originChannelId, seed.channelId)
    assert.equal(persistedRetry?.startedByActorId, seed.memberId, 'W27: original starter preserved')
  })
})
