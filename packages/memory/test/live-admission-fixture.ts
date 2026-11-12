import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import type { ModelClient } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { captureThought, type CaptureThoughtInput } from '../src/capture.js'

export const memoryAdmissionFixture = async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 6 })
  const ids = { organization: randomUUID(), project: randomUUID(), team: randomUUID(),
    sibling: randomUUID(), user: randomUUID(), other: randomUUID(), channel: randomUUID(), system: randomUUID() }
  await pool.query(`INSERT INTO organizations (id, name, created_at, updated_at)
    VALUES ($1, 'Memory admission fixture', now(), now())`, [ids.organization])
  await pool.query(`INSERT INTO users (id, uoa_sub, created_at, updated_at)
    VALUES ($1::uuid, $1::uuid::text, now(), now()), ($2::uuid, $2::uuid::text, now(), now())`, [ids.user, ids.other])
  await pool.query(`INSERT INTO projects (id, name, organization_id, created_at, updated_at)
    VALUES ($1, 'Memory project', $2, now(), now())`, [ids.project, ids.organization])
  await pool.query(`INSERT INTO teams (id, name, project_id, created_at, updated_at)
    VALUES ($1, 'Selected team', $3, now(), now()), ($2, 'Sibling team', $3, now(), now())`,
  [ids.team, ids.sibling, ids.project])
  await pool.query('UPDATE projects SET team_id = $1 WHERE id = $2', [ids.team, ids.project])
  await pool.query(`INSERT INTO channels
    (id, label, slug, type, visibility, organization_id, project_id, team_id, created_at, updated_at)
    VALUES ($1::uuid, 'Public room', $1::uuid::text, 'standard', 'public', $3, $4, $5, now(), now()),
      ($2::uuid, 'System room', $2::uuid::text, 'standard', 'public', $3, $4, $5, now(), now())`,
  [ids.channel, ids.system, ids.organization, ids.project, ids.team])
  await pool.query("UPDATE channels SET system_channel_type = 'agent_email' WHERE id = $1", [ids.system])
  const model = { embeddingModel: 'memory-test-v1',
    embed: async () => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => i === 0 ? 1 : 0),
  } as unknown as ModelClient
  const capture = (input: Partial<CaptureThoughtInput> = {}) => captureThought({
    content: `Memory ${randomUUID()}`, organizationId: ids.organization, projectId: ids.project,
    teamId: ids.team, ownerId: ids.user, ownerType: 'user', audienceType: 'team', audienceId: ids.team,
    skipExtraction: true, embedding: null, ...input,
  }, { pool, modelClient: model })
  const live = { kind: 'uoa' as const, organizationId: ids.organization, userId: ids.user,
    organizationRole: 'member', teamIds: [ids.team], teamRoles: { [ids.team]: 'member' } }
  const cleanup = async () => {
    await pool.query('DELETE FROM organizations WHERE id = $1', [ids.organization])
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[ids.user, ids.other]])
    await pool.end()
  }
  return { pool, ids, model, capture, live, cleanup }
}
