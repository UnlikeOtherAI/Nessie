import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { forgetThoughtOfRecord, thoughtRecordId } from '@nessie/memory'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { forgetAgentMemory, type AgentMemoriesDeps } from '../../../api/src/services/agent-memories.js'
import { runDatabaseTest } from './support.js'
import { withSeed } from './memory-gating-fixture.js'
import { scenario, revised } from './memory-team-practice-fixture.js'

for (const path of ['linked', 'learned', 'local', 'lifecycle']) for (const first of ['forget', 'publication']) {
  runDatabaseTest('authorized ' + path + ' Forget reaches replacements, first commit: ' + first, async t => {
    await withSeed(t, async (prisma, pool, s) => {
      const { agentId, organizationId, teamId, ceoId } = s
      await prisma.agent.update({ where: { id: agentId }, data: { ownerUserId: ceoId } })
      const source = await scenario(prisma, pool, s)
      await source.nominate()
      await source.execute(['share'])
      const [root] = await source.shared()
      assert.ok(root)
      const f = await scenario(prisma, pool, s)
      await prisma.thoughtRecall.create({ data: { thoughtId: root.id, requesterUserId: ceoId,
        channelId: s.financeRoomId, runId: f.run.id, queryText: 'test', rankPosition: 1, wasReferenced: true } })
      const correction = { ...revised, replaces: root.id }
      await f.nominate(correction)
      const local = path === 'local' ? await prisma.thought.create({ data: {
        content: 'An explicit source', contentHash: f.run.id, ownerType: 'user', ownerId: ceoId,
        organizationId, teamId, channelId: s.financeRoomId, threadId: source.run.threadId, userId: ceoId,
        memoryCategory: 'preference', audienceType: 'user', audienceId: ceoId, visibility: 'private',
        metadata: { memory_origin: 'agent_memory_save', requested_by_user_id: ceoId,
          source_message_id: source.message.id, source_run_id: source.run.id,
          source_channel_id: s.financeRoomId, source_thread_id: source.run.threadId },
      } }) : null
      if (path === 'linked' || path === 'lifecycle') await prisma.thought.update({ where: { id: root.id },
        data: { metadata: { ...root.metadata as object, remember_agent_id: agentId, remember_admission: 'admitted' } } })
      const recordId = thoughtRecordId(root.id)
      let remote = 0
      const deps: AgentMemoriesDeps = {
        prisma, pool, connection: {} as never, agentAuthority: async () => ({ canEdit: true, refusal: null }),
        readableScopeKeys: async () => ['team:' + teamId],
        client: { human: async (op: string) => {
          if (op === 'forget') { remote++; return {} }
          return { status: 'materialised', revision: { teamId, recordId,
            cohort: { scope: 'shared', agentId, organizationId, teamId },
            evidence: [{ source: { scopeKey: 'team:' + teamId } }] } }
        } } as never,
      }
      const forget = async () => {
        if (path === 'lifecycle') {
          assert.equal(await forgetThoughtOfRecord({ cohortAgentId: agentId, organizationId, teamId, recordId,
            userId: null }, pool), 1)
        } else {
          const actor = path === 'linked' ? { ...source.actor, actionContext: {
            ...source.actor.actionContext, uoaIdentity: { organizationId, teamId, subject: ceoId, tokenVersion: 1 },
          } } as AuthorizedActionContext : source.actor
          const alias = local ? 'local.' + local.id : 'learned.' + root.id
          assert.deepEqual(await forgetAgentMemory(deps, actor, agentId, path === 'linked' ? 'revision' : alias),
            { forgotten: true })
        }
      }
      let retirement: Promise<void> | undefined
      let waited = false
      const client = prisma.$extends({ query: { thought: { async create({ args, query }) {
        const result = await query(args)
        if (first === 'publication') {
          // Publisher holds the fence but has not retired the root yet. Wait
          // for authorization and the caller's actual attempt to take the fence.
          retirement = forget()
          void retirement.catch(() => undefined)
          for (let i = 0; i < 150; i++) {
            const waiters = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
              AND cardinality(pg_blocking_pids(pid))>0 AND query LIKE '%pg_advisory_xact_lock%'`)
            if (waiters.rowCount) { waited = true; break }
            await delay(10)
          }
        }
        return result
      } } } }) as unknown as PrismaClient
      await f.execute(['share'], { client, beforeSave: first === 'forget' ? forget : undefined })
      await retirement
      assert.equal(waited, first === 'publication')
      assert.equal(remote, path === 'linked' ? 1 : 0)
      assert.deepEqual(await f.shared(), [])
      assert.equal((await f.reviews())[0]?.decision, first === 'publication' ? 'share' : 'private')
      assert.equal((await pool.query(`SELECT id FROM thoughts WHERE team_id=$1 AND audience_type='team'
        AND embedding IS NOT NULL`, [teamId])).rowCount, 0)
    })
  })
}

runDatabaseTest('linked Forget cannot acknowledge an unretired practice with mismatched admission', async t => {
  await withSeed(t, async (prisma, pool, s) => {
    const f = await scenario(prisma, pool, s)
    await f.nominate()
    await f.execute(['share'])
    const [root] = await f.shared()
    assert.ok(root)
    const { agentId, organizationId, teamId } = s
    const actor = { ...f.actor, actionContext: { ...f.actor.actionContext,
      uoaIdentity: { organizationId, teamId, subject: s.ceoId, tokenVersion: 1 } } } as AuthorizedActionContext
    let calls = 0
    await assert.rejects(forgetAgentMemory({ prisma, pool, connection: {} as never,
      agentAuthority: async () => ({ canEdit: true, refusal: null }), readableScopeKeys: async () => ['team:' + teamId],
      client: { human: async () => {
        calls++
        return { status: 'materialised', revision: { teamId, recordId: thoughtRecordId(root.id),
          cohort: { scope: 'shared', agentId, organizationId, teamId },
          evidence: [{ source: { scopeKey: 'team:' + teamId } }] } }
      } } as never,
    }, actor, agentId, 'revision'), /cannot forget/)
    assert.equal(calls, 1)
    assert.equal((await f.shared()).length, 1)
  })
})
