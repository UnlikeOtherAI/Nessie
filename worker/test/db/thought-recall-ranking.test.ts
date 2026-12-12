import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { searchThoughtCandidatesInScopes } from '@nessie/retrieval'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'

import { runDatabaseTest } from './support.js'

/**
 * Recency moves a thought by a few places at most (docs/standards/agent-memories.md
 * → "Ranking"). The recall benchmark found the exact answer ranked under forty
 * newer, weaker matches while recency was added to the fused score; this pins
 * the bound.
 */

/** A unit vector at `cosine` to the question, which lies along the first axis. */
const vectorAt = (cosine: number, axis: number): string => {
  const values = Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  values[0] = cosine
  values[axis] = Math.sqrt(1 - cosine * cosine)
  return `[${values.join(',')}]`
}
const question = [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]

const withRoom = async (
  t: { after: (fn: () => Promise<void>) => void },
  run: (seed: { add: (input: { ageDays: number; content: string; cosine: number; sibling?: boolean }) => Promise<string>
    search: (text: string) => Promise<string[]> }) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const organization = await prisma.organization.create({ data: { name: `ranking-${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Ranking' } })
  const team = await prisma.team.create({ data: { projectId: project.id } })
  const otherProject = await prisma.project.create({ data: { organizationId: organization.id, name: 'Other ranking team' } })
  const siblingTeam = await prisma.team.create({ data: { projectId: otherProject.id } })
  const roomId = randomUUID()
  const agentId = randomUUID()
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await pool.end()
    await prisma.$disconnect()
  })
  let axis = 1
  await run({
    add: async ({ ageDays, content, cosine, sibling }) => {
      const id = randomUUID()
      await pool.query(
        `INSERT INTO thoughts (id, content, content_hash, embedding, owner_id, owner_type, audience_type,
           audience_id, organization_id, team_id, visibility, sensitivity_tier, importance, metadata, embedding_model, dims,
           created_at, updated_at)
         VALUES ($1::uuid, $2, $1, $3::vector, $4, 'agent'::"ThoughtOwnerType", 'channel'::"ThoughtAudienceType",
           $5::uuid, $6::uuid, $9::uuid, 'channel'::"ThoughtVisibility", 'normal', 0.5, '{}'::jsonb, 'test-embedding', $7,
           now() - make_interval(days => $8::int), now() - make_interval(days => $8::int))`,
        [id, content, vectorAt(cosine, axis), agentId, roomId, organization.id, EMBEDDING_DIMENSIONS, ageDays,
          sibling ? siblingTeam.id : team.id],
      )
      axis += 1
      return id
    },
    search: async (text) => (await searchThoughtCandidatesInScopes({
      audienceIds: [roomId], audienceTypes: ['channel'], currentAudienceId: roomId, currentAudienceType: 'channel',
      limit: 15, organizationId: organization.id, teamId: team.id,
      query: text, queryEmbedding: question, runningAgentId: agentId,
    }, pool)).map((row) => row.id),
  })
}

runDatabaseTest('a year-old exact answer stays in the first three among forty newer, weaker matches', async (t) => {
  await withRoom(t, async ({ add, search }) => {
    const answer = await add({ ageDays: 365, content: 'Expenses over 200 euros need finance approval.', cosine: 0.9 })
    for (let index = 0; index < 40; index += 1) {
      await add({ ageDays: 1 + (index % 7), content: `A recent note about something nearby, number ${index}.`,
        cosine: 0.6 - index * 0.005 })
    }
    const ranked = await search('What is the approval limit for expenses?')
    // Recency spans 5% of the fused score and neighbouring ranks sit about 1.6% apart.
    assert.ok(ranked.slice(0, 3).includes(answer), `ranked ${ranked.indexOf(answer) + 1}`)
  })
})

runDatabaseTest('between two near-equal matches, the newer one comes first', async (t) => {
  await withRoom(t, async ({ add, search }) => {
    const older = await add({ ageDays: 400, content: 'Standup is at 9:30.', cosine: 0.801 })
    const newer = await add({ ageDays: 3, content: 'Standup moved to 10:15.', cosine: 0.8 })
    const ranked = await search('What time is standup?')
    assert.deepEqual(ranked.slice(0, 2), [newer, older])
  })
})

runDatabaseTest('stronger sibling-team memories cannot displace the selected team’s only match', async t => {
  await withRoom(t, async ({ add, search }) => {
    const answer = await add({ ageDays: 1, content: 'Cobalt', cosine: 0.7 })
    assert.deepEqual(await search('Cobalt'), [answer])
    for (let i = 0; i < 16; i++) {
      await add({ ageDays: 1, content: 'Cobalt '.repeat(8), cosine: 0.99, sibling: true })
    }
    assert.deepEqual(await search('Cobalt'), [answer])
  })
})
