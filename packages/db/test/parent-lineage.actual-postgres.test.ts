import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createScopedPgPool, createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  withAdmittedTeamScope, withScopedPgTransaction, requireAdmittedTeamScope, type TeamScopeAdmission,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; actual parent integrity tests cannot skip.`)
  return value
}

test('final-row parent lineage survives legitimate moves and rejects conflicting references', async (t) => {
  const runtime = new URL(required('DATABASE_URL'))
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Parents ${randomUUID()}` } })
  const [human, other] = await Promise.all([0, 1].map(() => fixture.user.create({ data: {
    email: `${randomUUID()}@parents.invalid`, displayName: 'Local fixture',
  } })))
  assert.ok(human && other)
  const team = await fixture.team.create({ data: { organizationId: org.id, name: 'Parents' } })
  const session = await fixture.authSession.create({ data: {
    id: randomUUID(), userId: human.id, selectedOrganizationId: org.id, selectedTeamId: team.id,
  } })
  const admitter = createTeamScopeAdmitter({ verify: async (): Promise<TeamScopeAdmission> => ({
    organizationId: org.id, teamId: team.id, principalId: human.id, principalKind: 'user', subjectVersion: '0',
    authorityKind: 'human_session', authorityRef: session.id, authorityFence: '0',
    externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000,
  }) })
  const db = getPrismaClient({ connectionLimit: 2 })
  const pool = createScopedPgPool(runtime.toString(), { max: 2 })
  const scoped = async <T>(body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit('exact local fixture'), async () => await body())
  try {
    const projects = await scoped(() => Promise.all(['One', 'Two'].map((name) =>
      db.project.create({ data: { organizationId: org.id, name } }))))
    const [one, two] = projects
    assert.ok(one && two)
    const agent = await scoped(() => db.agent.create({ data: {
      organizationId: org.id, projectId: one.id, name: 'Reusable team agent',
    } }))
    await t.test('every literal reverse branch executes against the actual schema', async () => {
      // This is compilation coverage, separate from the restricted-role behavior
      // tests below. The privileged fixture returns no payload or private rows.
      const rules: Array<{ target: string; child: string; query: string }> =
        JSON.parse(await readFile(new URL('../scripts/reverse-lineage-queries.json', import.meta.url), 'utf8'))
      assert.equal(rules.length, 1602)
      const bodies = await fixture.$queryRawUnsafe<Array<{ prosrc: string }>>(`SELECT prosrc FROM pg_proc p
        JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='security'
        AND p.proname LIKE 'recheck_%_current_dependents'`)
      assert.equal(bodies.length, 122)
      assert.ok(bodies.every((body) => body.prosrc.includes('isolation_lineage.row_anchor')))
      const anchor = JSON.stringify({ id: randomUUID(), organization_id: randomUUID(), team_id: randomUUID(),
        board_id: randomUUID(), consumer_organization_id: randomUUID(), user_id: randomUUID(),
        agent_id: randomUUID(), page_id: randomUUID(), role: 'fixture', seq: '-1', slug: randomUUID() })
      for (const rule of rules) {
        assert.ok(!rule.query.includes('ancho('))
        await fixture.$queryRawUnsafe(rule.query, anchor)
      }
    })
    await t.test('same-team board/type mismatches fail while a final consistent callback move succeeds', async () => scoped(async () => {
      const boards = await Promise.all([one, one, two].map((project, position) => db.board.create({ data: {
        organizationId: org.id, projectId: project.id, name: `Board ${position}`, position,
      } })))
      const [a, b, foreignProject] = boards
      assert.ok(a && b && foreignProject)
      const types = await Promise.all([a, b].map((board) => db.taskType.create({ data: {
        organizationId: org.id, projectId: one.id, boardId: board.id, name: 'Task', normalizedName: 'task',
        icon: 'task', position: 0,
      } })))
      const [ta, tb] = types
      assert.ok(ta && tb)
      const task = await db.task.create({ data: {
        organizationId: org.id, projectId: one.id, boardId: a.id, typeId: ta.id, title: 'Consistent task',
      } })
      await assert.rejects(db.task.update({ where: { id: task.id }, data: { typeId: tb.id } }))
      await assert.rejects(pool.query('UPDATE tasks SET board_id=$1::uuid WHERE id=$2::uuid', [foreignProject.id, task.id]))
      await db.$transaction(async (tx) => {
        await tx.task.update({ where: { id: task.id }, data: { boardId: b.id } })
        await tx.task.update({ where: { id: task.id }, data: { typeId: tb.id } })
      })
      const moved = await db.task.findUniqueOrThrow({ where: { id: task.id } })
      assert.equal(moved.boardId, b.id)
      assert.equal(moved.typeId, tb.id)
      await assert.rejects(db.board.update({ where: { id: b.id }, data: { projectId: two.id } }))
      assert.equal((await db.board.findUniqueOrThrow({ where: { id: b.id } })).projectId, one.id)
      await assert.rejects(pool.query('UPDATE tasks SET id=$1::uuid WHERE id=$2::uuid', [randomUUID(), task.id]))
    }))
    await t.test('competing parent and child structural writers cannot commit an inconsistent lineage', async () => {
      for (const first of ['parent', 'child'] as const) {
        const board = await scoped(() => db.board.create({ data: {
          organizationId: org.id, projectId: one.id, name: `Concurrent ${first}`, position: 0,
        } }))
        let release!: () => void
        const started = new Promise<void>((resolve) => { release = resolve })
        const writer = async (kind: 'parent' | 'child', hold: boolean): Promise<void> => {
          const scope = await admitter.admit('exact local fixture')
          await withAdmittedTeamScope(scope, () => withScopedPgTransaction(pool, scope, async (tx) => {
            if (kind === 'parent') {
              await tx.query('UPDATE boards SET project_id=$1::uuid WHERE id=$2::uuid', [two.id, board.id])
            } else {
              await tx.query(`INSERT INTO tasks(id,organization_id,project_id,board_id,title,updated_at)
                VALUES(gen_random_uuid(),$1::uuid,$2::uuid,$3::uuid,'Competing child',now())`, [org.id, one.id, board.id])
            }
            if (hold) { release(); await tx.query('SELECT pg_sleep(0.15)') }
          }))
        }
        const leading = writer(first, true)
        await started
        const trailing = writer(first === 'parent' ? 'child' : 'parent', false)
        const results = await Promise.allSettled([leading, trailing])
        assert.equal(results[0]!.status, 'fulfilled')
        assert.equal(results[1]!.status, 'rejected')
        await scoped(async () => {
          const final = await db.board.findUniqueOrThrow({ where: { id: board.id } })
          const children = await db.task.findMany({ where: { boardId: board.id } })
          assert.ok(children.every((task) => task.projectId === final.projectId))
          assert.equal(children.length, first === 'child' ? 1 : 0)
        })
      }
    })
    await t.test('root conversations remain exact while a reusable agent may run in another project', async () => scoped(async () => {
      const channels = await Promise.all([one, two].map((project) => db.channel.create({ data: {
        organizationId: org.id, teamId: team.id, projectId: project.id, label: 'Parents', slug: randomUUID(),
      } })))
      const threads = await Promise.all(channels.map((channel) => db.thread.create({ data: {
        channelId: channel.id, agentId: agent.id,
      } })))
      const [a, b] = threads
      assert.ok(a && b)
      const root = await db.message.create({ data: { threadId: a.id, userId: human.id, role: 'user', content: 'Root' } })
      await assert.rejects(db.message.create({ data: {
        threadId: b.id, userId: human.id, role: 'user', content: 'Wrong thread', rootMessageId: root.id,
      } }))
      const reply = await db.message.create({ data: {
        threadId: a.id, userId: human.id, role: 'user', content: 'Exact reply', rootMessageId: root.id,
      } })
      assert.equal(reply.rootMessageId, root.id)
      const run = await db.run.create({ data: { agentId: agent.id, threadId: b.id, principalUserId: human.id } })
      assert.equal(run.agentId, agent.id)
      assert.equal(run.threadId, b.id)
    }))
    await t.test('scalar target deletion refuses an orphan and permits removal of the dependent first', async () => scoped(async () => {
      const target = await db.agent.create({ data: { organizationId: org.id, name: 'Private memory target' } })
      const thought = await db.thought.create({ data: { organizationId: org.id, content: 'Owned memory',
        contentHash: randomUUID(), ownerType: 'user', ownerId: human.id, audienceType: 'team', audienceId: team.id,
        privateToAgentId: target.id, visibility: 'team' } })
      await assert.rejects(db.agent.delete({ where: { id: target.id } }))
      assert.equal((await db.thought.findUniqueOrThrow({ where: { id: thought.id } })).privateToAgentId, target.id)
      await withScopedPgTransaction(pool, requireAdmittedTeamScope(), async (tx) => {
        await tx.query('DELETE FROM thoughts WHERE id=$1::uuid', [thought.id])
        await tx.query('DELETE FROM agents WHERE id=$1::uuid', [target.id])
        await tx.query('SET CONSTRAINTS ALL IMMEDIATE')
      })
      assert.equal(await db.agent.findUnique({ where: { id: target.id } }), null)
    }))
    await t.test('private model branches cannot borrow an organization-control parent', async () => scoped(async () => {
      const attributes = { organizationId: org.id, connectorKind: 'compiled' as const,
        createdByActorId: human.id, updatedByActorId: human.id }
      const provider = await db.inferenceProvider.create({ data: { ...attributes,
        providerKey: randomUUID(), displayName: 'Team provider' } })
      const model = await db.inferenceModel.create({ data: { organizationId: org.id, providerId: provider.id,
        model: 'fixture', createdByActorId: human.id, updatedByActorId: human.id } })
      assert.equal(provider.dataKind, 'TEAM_PROVIDER')
      assert.equal(model.dataKind, 'TEAM_MODEL')
      const control = await fixture.inferenceProvider.create({ data: { ...attributes, providerKey: randomUUID(),
        displayName: 'Control capability', dataKind: 'ORG_PROVIDER_POLICY', isolationState: 'active',
        controlProvenanceDigest: 'a'.repeat(64) } })
      await assert.rejects(db.inferenceModel.create({ data: { organizationId: org.id, providerId: control.id,
        model: 'forged-private-parent', createdByActorId: human.id, updatedByActorId: human.id } }))
    }))
    await t.test('shared-channel task sets require an explicit binding, not an inferred agent', async () => scoped(async () => {
      const channel = await db.channel.create({ data: { organizationId: org.id, teamId: team.id,
        projectId: one.id, label: 'Shared', slug: randomUUID() } })
      const thread = await db.thread.create({ data: { channelId: channel.id } })
      const data = { organizationId: org.id, ownerUserId: human.id, executionAgentId: agent.id,
        executionThreadId: thread.id, name: 'Shared task set', objective: 'Fixture', instructions: 'Fixture',
        processor: {}, capacityKey: 'fixture', output: {}, launchOrigin: {}, disclosure: {} }
      await assert.rejects(db.taskSet.create({ data }))
      await db.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id } })
      const taskSet = await db.taskSet.create({ data })
      assert.equal(taskSet.executionThreadId, thread.id)
    }))
    await t.test('app-agent cache is private to its sole-human DM and becomes unreadable after audience expansion', async () => scoped(async () => {
      const app = await db.agent.create({ data: { organizationId: org.id, name: 'Shared app blueprint', ownerUserId: null } })
      const channel = await db.channel.create({ data: { organizationId: org.id, teamId: team.id,
        projectId: one.id, type: 'dm', visibility: 'private', label: 'Private home', slug: randomUUID() } })
      await db.channelMember.create({ data: { channelId: channel.id, userId: human.id } })
      await db.agentBinding.create({ data: { channelId: channel.id, agentId: app.id } })
      const row = await db.agentConversationSuggestions.create({ data: {
        organizationId: org.id, userId: human.id, agentId: app.id, questions: ['Own cached suggestion'],
      } })
      assert.equal(row.agentId, app.id)
      assert.equal((await db.agentConversationSuggestions.findMany({ where: { agentId: app.id } })).length, 1)
      await db.channelMember.create({ data: { channelId: channel.id, userId: other.id } })
      assert.deepEqual(await db.agentConversationSuggestions.findMany({ where: { agentId: app.id } }), [])
      const forged = await pool.query('SELECT security.suggestion_row_permitted($1::uuid,$2::uuid,$3::uuid,$4::uuid) AS valid',
        [org.id, randomUUID(), human.id, app.id])
      assert.equal(forged.rows[0].valid, false)
    }))
  } finally {
    await pool.end()
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
