import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  withAdmittedTeamScope, type TeamScopeAdmission,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; actual PostgreSQL tests cannot skip.`)
  return value
}

test('original source grants cannot revive through lifecycle or metadata writes', async (t) => {
  const runtime = new URL(required('DATABASE_URL'))
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Lifecycle ${randomUUID()}` } })
  const human = await fixture.user.create({ data: { email: `${randomUUID()}@lifecycle.invalid`, displayName: 'Local fixture' } })
  const team = await fixture.team.create({ data: { organizationId: org.id, name: 'Lifecycle' } })
  const session = await fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })
  await fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings
    (session_id,scope_generation,principal_id,subject_version,organization_id,team_id,
     provider_id,evidence_digest,expires_at)
    VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,'local-fixture',$5,now()+interval '1 hour')`,
  session.id, human.id, org.id, team.id, 'a'.repeat(64))
  const scope = await createTeamScopeAdmitter({ verify: async (): Promise<TeamScopeAdmission> => ({
    organizationId: org.id, teamId: team.id, principalId: human.id, principalKind: 'user', subjectVersion: '0',
    authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0',
    externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000,
  }) }).admit('exact fixture session')
  const db = getPrismaClient({ connectionLimit: 1 })
  try {
    await withAdmittedTeamScope(scope, async () => {
      const project = await db.project.create({ data: { organizationId: org.id, name: 'Lifecycle' } })
      const agent = await db.agent.create({ data: { organizationId: org.id, projectId: project.id, name: 'Lifecycle' } })
      const channel = await db.channel.create({ data: { organizationId: org.id, teamId: team.id,
        projectId: project.id, label: 'Lifecycle', slug: randomUUID() } })
      const thread = await db.thread.create({ data: { channelId: channel.id, agentId: agent.id } })
      await t.test('workflow and environment children refuse source substitution and unproven snapshots', async () => {
        const actor = { organizationId: org.id, createdByActorType: 'user', createdByActorId: human.id }
        const template = await db.workflowTemplate.create({ data: { ...actor, name: 'Source fixture' } })
        const installation = await db.workflowInstallation.create({ data: { ...actor,
          workflowTemplateId: template.id, workflowTemplateVersion: 1, projectId: project.id, channelId: channel.id } })
        const workflow = await db.workflowRun.create({ data: { organizationId: org.id, installationId: installation.id,
          startedByActorType: 'user', startedByActorId: human.id } })
        const environment = await db.executionEnvironmentTemplate.create({ data: { ...actor,
          name: 'Source fixture', provider: 'docker', mode: 'container' } })
        const instance = await db.executionEnvironmentInstance.create({ data: { organizationId: org.id,
          templateId: environment.id, workflowRunId: workflow.id, launchedByActorType: 'user', launchedByActorId: human.id } })
        assert.ok(workflow.sourceAuthorityRef)
        assert.match(workflow.sourceAuthorityFence!, /^[0-9a-f]{64}$/)
        assert.equal(instance.sourceAuthorityRef, workflow.sourceAuthorityRef)
        assert.equal(instance.sourceAuthorityFence, workflow.sourceAuthorityFence)
        for (const [table, id] of [['workflow_runs', workflow.id], ['execution_environment_instances', instance.id]]) {
          await assert.rejects(db.$executeRawUnsafe(`UPDATE ${table} SET source_authority_ref=$1::uuid,
            source_authority_fence=$2 WHERE id=$3::uuid`, randomUUID(), 'a'.repeat(64), id))
        }
        await assert.rejects(db.workflowRun.create({ data: { organizationId: org.id, installationId: installation.id,
          startedByActorType: 'user', startedByActorId: human.id, sourceAuthorityRef: randomUUID(), sourceAuthorityFence: 'a'.repeat(64) } }))
      })
      await t.test('task set progress preserves generation; pause and resume revoke the captured generation', async () => {
        const task = await db.taskSet.create({ data: { organizationId: org.id, ownerUserId: human.id,
          executionAgentId: agent.id, executionThreadId: thread.id, name: 'Tasks', objective: 'Fixture', instructions: 'Fixture',
          processor: {}, capacityKey: 'fixture', output: {}, launchOrigin: {}, disclosure: {} } })
        for (const status of ['importing', 'ready', 'running', 'waiting', 'completed']) {
          assert.equal((await db.taskSet.update({ where: { id: task.id }, data: { status } })).sourceAuthorityGeneration, 1n)
        }
        assert.equal((await db.taskSet.update({ where: { id: task.id }, data: { status: 'ready' } })).sourceAuthorityGeneration, 2n)
        assert.equal((await db.taskSet.update({ where: { id: task.id }, data: { status: 'paused' } })).sourceAuthorityGeneration, 3n)
        assert.equal((await db.taskSet.update({ where: { id: task.id }, data: { status: 'ready' } })).sourceAuthorityGeneration, 4n)
        await assert.rejects(db.$executeRawUnsafe('UPDATE task_sets SET status=$1 WHERE id=$2::uuid', 'unreviewed', task.id))
      })
      await t.test('terminal todo/reminder resurrection and policy reactivation require new source generations', async () => {
        const todo = await db.agentTodo.create({ data: { organizationId: org.id, agentId: agent.id, threadId: thread.id, title: 'Fixture' } })
        assert.equal((await db.agentTodo.update({ where: { id: todo.id }, data: { status: 'completed' } })).sourceAuthorityGeneration, 1n)
        assert.equal((await db.agentTodo.update({ where: { id: todo.id }, data: { status: 'open' } })).sourceAuthorityGeneration, 2n)
        const reminder = await db.agentReminder.create({ data: { agentId: agent.id, threadId: thread.id, dueAt: new Date(), note: 'Fixture' } })
        assert.equal((await db.agentReminder.update({ where: { id: reminder.id }, data: {
          status: 'fired', firedAt: new Date(),
        } })).sourceAuthorityGeneration, 1n)
        assert.equal((await db.agentReminder.update({ where: { id: reminder.id }, data: {
          status: 'pending', firedAt: null,
        } })).sourceAuthorityGeneration, 2n)
        const policy = await db.executorStandingPolicy.create({ data: { organizationId: org.id, authorUserId: human.id,
          agentId: agent.id, hostProfile: {}, triggerDigest: randomUUID() } })
        assert.equal((await db.executorStandingPolicy.update({ where: { id: policy.id }, data: {
          status: 'live', confirmedAt: new Date(), authorOrigin: {},
        } })).sourceAuthorityGeneration, 2n)
        assert.equal((await db.executorStandingPolicy.update({ where: { id: policy.id }, data: {
          status: 'suspended', suspendedReason: 'trigger_changed',
        } })).sourceAuthorityGeneration, 3n)
        assert.equal((await db.executorStandingPolicy.update({ where: { id: policy.id }, data: {
          status: 'live', suspendedReason: null,
        } })).sourceAuthorityGeneration, 4n)
      })
      await t.test('DeepCRM health/projection bookkeeping cannot rewrite identity or unreviewed metadata', async () => {
        // A deployment descriptor is fixture-created only when absent; it is never overwritten.
        await fixture.integratedProduct.upsert({ where: { slug: 'deep-crm' }, update: {}, create: { slug: 'deep-crm',
          name: 'DeepCRM', summary: 'Fixture descriptor', category: 'crm_sales', authMode: 'uoa_sso', defaultInstallState: 'installable' } })
        const metadata = { authority: { principal: human.id }, sync: { identity: { userId: human.id, teamId: team.id },
          lastAttemptAt: 'before', lastSyncedAt: 'before', health: 'unknown', healthReason: 'before', healthRevision: 0,
          toolListEtag: 'before', counts: { tools: 0, explicit: 0, groups: 0 }, guides: [] } }
        const enabled = await db.productTeamEnablement.create({ data: { organizationId: org.id, teamId: team.id,
          productSlug: 'deep-crm', configuredByUserId: human.id, metadata } })
        const progress = { ...metadata, sync: { ...metadata.sync, lastAttemptAt: 'after', lastSyncedAt: 'after',
          health: 'healthy', healthReason: 'after', healthRevision: 1, toolListEtag: 'after',
          counts: { tools: 3, explicit: 2, groups: 1 }, guides: ['guide'] } }
        assert.equal((await db.productTeamEnablement.update({ where: { id: enabled.id }, data: { metadata: progress } })).sourceAuthorityGeneration, 1n)
        const identity = { ...progress, sync: { ...progress.sync, identity: { ...progress.sync.identity, teamId: randomUUID() } } }
        assert.equal((await db.productTeamEnablement.update({ where: { id: enabled.id }, data: { metadata: identity } })).sourceAuthorityGeneration, 2n)
        assert.equal((await db.productTeamEnablement.update({ where: { id: enabled.id }, data: {
          metadata: { ...identity, unexpectedAuthority: true },
        } })).sourceAuthorityGeneration, 3n)
      })
      await t.test('control policy roles and subjects stay disjoint from team actor bindings', async () => {
        const rule = await db.policyRule.create({ data: { organizationId: org.id, scope: 'team', scopeId: team.id,
          resourceType: 'agent', action: 'view', effect: 'allow', createdBy: human.id } })
        const binding = await db.policyBinding.create({ data: { policyRuleId: rule.id, actorType: 'user', actorId: human.id } })
        assert.equal(binding.dataKind, 'TEAM_BINDING')
        await assert.rejects(db.policyBinding.create({ data: { policyRuleId: rule.id, actorType: 'role', actorId: 'owner' } }))
        const control = await fixture.policyRule.create({ data: { organizationId: org.id, scope: 'organization', scopeId: org.id,
          resourceType: 'admin', action: 'admin', effect: 'allow', createdBy: human.id,
          dataKind: 'ORG_ACCESS_POLICY', controlProvenanceDigest: 'a'.repeat(64), isolationState: 'active' } })
        const row = { organization_id: org.id, team_id: null, data_kind: 'ORG_ACCESS_BINDING',
          control_provenance_digest: 'a'.repeat(64), policy_rule_id: control.id }
        const valid = async (actor_type: string, actor_id: string): Promise<boolean> => {
          const rows = await fixture.$queryRawUnsafe<Array<{ valid: boolean }>>(
            'SELECT security.valid_policy_bindings_references($1::jsonb) AS valid', JSON.stringify({ ...row, actor_type, actor_id }))
          return rows[0]!.valid
        }
        assert.equal(await valid('role', 'owner'), true)
        assert.equal(await valid('subject', 'uoa-stable-subject'), true)
        assert.equal(await valid('role', '*'), false)
        assert.equal(await valid('user', human.id), false)
        assert.equal(await valid('agent', agent.id), false)
      })
    })
  } finally {
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
