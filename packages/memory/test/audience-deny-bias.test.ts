import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { Pool } from 'pg'

const vectorLiteral = (): string =>
  `[${[1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)].join(',')}]`

const runIfDatabase = process.env.DATABASE_URL ? test : test.skip

runIfDatabase('scoped recall denies channel and team memories in incompatible audiences', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const ids = {
    agent: randomUUID(),
    currentChannel: randomUUID(),
    outsider: randomUUID(),
    org: randomUUID(),
    project: randomUUID(),
    sourceChannel: randomUUID(),
    team: randomUUID(),
    teamThought: randomUUID(),
    userA: randomUUID(),
    userB: randomUUID(),
    writtenThought: randomUUID(),
  }

  try {
    await pool.query(
      `INSERT INTO users (id, email, display_name, created_at, updated_at)
       VALUES
         ($1, $2, 'User A', now(), now()),
         ($3, $4, 'User B', now(), now()),
         ($5, $6, 'Outsider', now(), now())`,
      [
        ids.userA,
        `${ids.userA}@example.test`,
        ids.userB,
        `${ids.userB}@example.test`,
        ids.outsider,
        `${ids.outsider}@example.test`,
      ],
    )
    await pool.query(
      `INSERT INTO organizations (id, name, created_at, updated_at)
       VALUES ($1, 'Deny Bias Org', now(), now())`,
      [ids.org],
    )
    await pool.query(
      `INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
       VALUES
         ($1, $2, $3, 'member', now()),
         ($4, $2, $5, 'member', now()),
         ($6, $2, $7, 'member', now())`,
      [
        randomUUID(),
        ids.org,
        ids.userA,
        randomUUID(),
        ids.userB,
        randomUUID(),
        ids.outsider,
      ],
    )
    await pool.query(
      `INSERT INTO projects (id, name, organization_id, created_at, updated_at)
       VALUES ($1, 'Deny Bias Project', $2, now(), now())`,
      [ids.project, ids.org],
    )
    await pool.query(
      `INSERT INTO teams (id, name, project_id, created_at, updated_at)
       VALUES ($1, 'Management', $2, now(), now())`,
      [ids.team, ids.project],
    )
    await pool.query(
      `INSERT INTO team_members (id, team_id, user_id, role, created_at)
       VALUES ($1, $2, $3, 'member', now()), ($4, $2, $5, 'member', now())`,
      [randomUUID(), ids.team, ids.userA, randomUUID(), ids.userB],
    )
    await pool.query(
      `INSERT INTO channels (id, label, organization_id, project_id, team_id, slug, created_at, updated_at)
       VALUES
         ($1, 'management-private', $2, $3, $4, 'management-private', now(), now()),
         ($5, 'client-shared', $2, $3, $4, 'client-shared', now(), now())`,
      [ids.sourceChannel, ids.org, ids.project, ids.team, ids.currentChannel],
    )
    await pool.query(
      `INSERT INTO channel_members (id, channel_id, user_id, created_at)
       VALUES
         ($1, $2, $3, now()),
         ($4, $2, $5, now()),
         ($6, $7, $3, now()),
         ($8, $7, $9, now())`,
      [
        randomUUID(),
        ids.sourceChannel,
        ids.userA,
        randomUUID(),
        ids.userB,
        randomUUID(),
        ids.currentChannel,
        randomUUID(),
        ids.outsider,
      ],
    )
    await pool.query(
      `INSERT INTO thoughts (
         id, content, content_hash, embedding, owner_id, owner_type,
         audience_type, audience_id, organization_id, project_id, team_id,
         channel_id, visibility, sensitivity_tier, importance, metadata,
         embedding_model, dims, created_at, updated_at
       )
       VALUES
         (
           $1, 'Layoff planning remains confidential to management.',
           $2, $3::vector, $4, 'service', 'channel', $5,
           $6, $7, $8, $5, 'channel', 'normal', 0.9, '{}'::jsonb,
           'test-embedding', ${EMBEDDING_DIMENSIONS}, now(), now()
         ),
         (
           $9, 'Management budget constraint is confidential.',
           $10, $3::vector, $4, 'service', 'team', $8,
           $6, $7, $8, NULL, 'team', 'normal', 0.9, '{}'::jsonb,
           'test-embedding', ${EMBEDDING_DIMENSIONS}, now(), now()
         )`,
      [
        ids.writtenThought,
        `hash-${ids.writtenThought}`,
        vectorLiteral(),
        ids.agent,
        ids.sourceChannel,
        ids.org,
        ids.project,
        ids.team,
        ids.teamThought,
        `hash-${ids.teamThought}`,
      ],
    )

    const incompatible = await pool.query(
      `SELECT id
       FROM match_thoughts_in_scopes(
         $1::vector,
         'confidential management',
         $2::uuid,
         ARRAY['channel', 'team']::text[],
         ARRAY[$3::uuid, $4::uuid],
         'channel'::"ThoughtAudienceType",
         $5::uuid,
         $6::uuid,
         0.1,
         10
       )`,
      [
        vectorLiteral(),
        ids.org,
        ids.sourceChannel,
        ids.team,
        ids.currentChannel,
        ids.agent,
      ],
    )

    assert.deepEqual(incompatible.rows, [])

    const compatible = await pool.query<{ id: string }>(
      `SELECT id
       FROM match_thoughts_in_scopes(
         $1::vector,
         'confidential management',
         $2::uuid,
         ARRAY['channel', 'team']::text[],
         ARRAY[$3::uuid, $4::uuid],
         'channel'::"ThoughtAudienceType",
         $3::uuid,
         $5::uuid,
         0.1,
         10
       )`,
      [
        vectorLiteral(),
        ids.org,
        ids.sourceChannel,
        ids.team,
        ids.agent,
      ],
    )

    assert.deepEqual(
      compatible.rows.map((row) => row.id).sort(),
      [ids.teamThought, ids.writtenThought].sort(),
    )
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = $1', [ids.org])
    await pool.query(
      'DELETE FROM users WHERE id = ANY($1::uuid[])',
      [[ids.userA, ids.userB, ids.outsider]],
    )
    await pool.end()
  }
})

runIfDatabase('UOA-bound orgs resolve user audiences without organization_members while preserving deny bias', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const ids = {
    agent: randomUUID(),
    channelThought: randomUUID(),
    org: randomUUID(),
    outsider: randomUUID(),
    personalDm: randomUUID(),
    personalThought: randomUUID(),
    project: randomUUID(),
    sharedChannel: randomUUID(),
    sourceChannel: randomUUID(),
    team: randomUUID(),
    userA: randomUUID(),
  }

  try {
    await pool.query(
      `INSERT INTO users (id, email, display_name, uoa_sub, created_at, updated_at)
       VALUES
         ($1, $2, 'UOA User A', $3, now(), now()),
         ($4, $5, 'UOA Outsider', $6, now(), now())`,
      [
        ids.userA, `${ids.userA}@example.test`, `uoa-sub-${ids.userA}`,
        ids.outsider, `${ids.outsider}@example.test`, `uoa-sub-${ids.outsider}`,
      ],
    )
    // UOA-bound org: external_org_id set, intentionally ZERO organization_members rows.
    await pool.query(
      `INSERT INTO organizations (id, name, external_org_id, created_at, updated_at)
       VALUES ($1, 'UOA Deny Bias Org', $2, now(), now())`,
      [ids.org, `uoa-org-${ids.org}`],
    )
    await pool.query(
      `INSERT INTO projects (id, name, organization_id, created_at, updated_at)
       VALUES ($1, 'UOA Project', $2, now(), now())`,
      [ids.project, ids.org],
    )
    await pool.query(
      `INSERT INTO teams (id, name, project_id, created_at, updated_at)
       VALUES ($1, 'UOA Team', $2, now(), now())`,
      [ids.team, ids.project],
    )
    await pool.query(
      `INSERT INTO channels (id, label, organization_id, project_id, team_id, slug, created_at, updated_at)
       VALUES
         ($1, 'uoa-private', $2, $3, $4, 'uoa-private', now(), now()),
         ($5, 'uoa-shared', $2, $3, $4, 'uoa-shared', now(), now()),
         ($6, 'uoa-dm', $2, $3, $4, 'uoa-dm', now(), now())`,
      [ids.sourceChannel, ids.org, ids.project, ids.team, ids.sharedChannel, ids.personalDm],
    )
    await pool.query(
      `INSERT INTO channel_members (id, channel_id, user_id, created_at)
       VALUES
         ($1, $2, $3, now()),
         ($4, $5, $3, now()),
         ($6, $5, $7, now()),
         ($8, $9, $3, now())`,
      [
        randomUUID(), ids.sourceChannel, ids.userA,
        randomUUID(), ids.sharedChannel,
        randomUUID(), ids.outsider,
        randomUUID(), ids.personalDm,
      ],
    )
    await pool.query(
      `INSERT INTO thoughts (
         id, content, content_hash, embedding, owner_id, owner_type,
         audience_type, audience_id, organization_id, project_id, team_id,
         channel_id, user_id, visibility, sensitivity_tier, importance, metadata,
         embedding_model, dims, created_at, updated_at
       )
       VALUES
         (
           $1, 'UOA private channel note.', $2, $3::vector, $4, 'service',
           'channel', $5, $6, $7, $8, $5, NULL, 'channel', 'normal', 0.9,
           '{}'::jsonb, 'test-embedding', ${EMBEDDING_DIMENSIONS}, now(), now()
         ),
         (
           $9, 'UOA personal user note.', $10, $3::vector, $4, 'service',
           'user', $11, $6, $7, $8, NULL, $11, 'private', 'normal', 0.9,
           '{}'::jsonb, 'test-embedding', ${EMBEDDING_DIMENSIONS}, now(), now()
         )`,
      [
        ids.channelThought, `hash-${ids.channelThought}`, vectorLiteral(), ids.agent,
        ids.sourceChannel, ids.org, ids.project, ids.team,
        ids.personalThought, `hash-${ids.personalThought}`, ids.userA,
      ],
    )

    // 1. Admitted UOA user searching channel scope with output audience ('user', userA).
    const admittedSearch = await pool.query<{ id: string }>(
      `SELECT id FROM match_thoughts_in_scopes(
         $1::vector, 'UOA private channel note', $2::uuid,
         ARRAY['channel']::text[], ARRAY[$3::uuid],
         'user'::"ThoughtAudienceType", $4::uuid, $5::uuid, 0.1, 10, $6::uuid
       )`,
      [vectorLiteral(), ids.org, ids.sourceChannel, ids.userA, ids.agent, ids.team],
    )
    assert.deepEqual(admittedSearch.rows.map((r) => r.id), [ids.channelThought])

    // 2. UOA outsider NOT in sourceChannel is still denied.
    const outsiderSearch = await pool.query<{ id: string }>(
      `SELECT id FROM match_thoughts_in_scopes(
         $1::vector, 'UOA private channel note', $2::uuid,
         ARRAY['channel']::text[], ARRAY[$3::uuid],
         'user'::"ThoughtAudienceType", $4::uuid, $5::uuid, 0.1, 10, $6::uuid
       )`,
      [vectorLiteral(), ids.org, ids.sourceChannel, ids.outsider, ids.agent, ids.team],
    )
    assert.deepEqual(outsiderSearch.rows, [])

    // 3. Shared multi-user channel still cannot read userA's personal 'user' thought.
    const sharedPersonalLeak = await pool.query<{ id: string }>(
      `SELECT id FROM match_thoughts_in_scopes(
         $1::vector, 'UOA personal user note', $2::uuid,
         ARRAY['user']::text[], ARRAY[$3::uuid],
         'channel'::"ThoughtAudienceType", $4::uuid, $5::uuid, 0.1, 10, $6::uuid
       )`,
      [vectorLiteral(), ids.org, ids.userA, ids.sharedChannel, ids.agent, ids.team],
    )
    assert.deepEqual(sharedPersonalLeak.rows, [])

    // 4. userA's 1-member personal DM CAN read userA's personal 'user' thought.
    const personalDmRecall = await pool.query<{ id: string }>(
      `SELECT id FROM match_thoughts_in_scopes(
         $1::vector, 'UOA personal user note', $2::uuid,
         ARRAY['user']::text[], ARRAY[$3::uuid],
         'channel'::"ThoughtAudienceType", $4::uuid, $5::uuid, 0.1, 10, $6::uuid
       )`,
      [vectorLiteral(), ids.org, ids.userA, ids.personalDm, ids.agent, ids.team],
    )
    assert.deepEqual(personalDmRecall.rows.map((r) => r.id), [ids.personalThought])
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = $1', [ids.org])
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[ids.userA, ids.outsider]])
    await pool.end()
  }
})

runIfDatabase('match_thoughts_in_scopes relaxes plain multi-term queries while keeping strict rank and operators', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const ids = {
    agent: randomUUID(),
    archived: randomUUID(),
    channel: randomUUID(),
    exact: randomUUID(),
    irrelevant: randomUUID(),
    org: randomUUID(),
    project: randomUUID(),
    singleOverlap: randomUUID(),
    team: randomUUID(),
    template: randomUUID(),
    user: randomUUID(),
  }

  try {
    await pool.query(
      `INSERT INTO users (id, email, display_name, created_at, updated_at)
       VALUES ($1, $2, 'Lexical Tester', now(), now())`,
      [ids.user, `${ids.user}@example.test`],
    )
    await pool.query(
      `INSERT INTO organizations (id, name, created_at, updated_at) VALUES ($1, 'Lexical Org', now(), now())`,
      [ids.org],
    )
    await pool.query(
      `INSERT INTO organization_members (id, organization_id, user_id, role, created_at)
       VALUES ($1, $2, $3, 'member', now())`,
      [randomUUID(), ids.org, ids.user],
    )
    await pool.query(
      `INSERT INTO projects (id, name, organization_id, created_at, updated_at) VALUES ($1, 'Lexical Proj', $2, now(), now())`,
      [ids.project, ids.org],
    )
    await pool.query(
      `INSERT INTO teams (id, name, project_id, created_at, updated_at) VALUES ($1, 'Lexical Team', $2, now(), now())`,
      [ids.team, ids.project],
    )
    await pool.query(
      `INSERT INTO channels (id, label, organization_id, project_id, team_id, slug, created_at, updated_at)
       VALUES ($1, 'lexical-room', $2, $3, $4, 'lexical-room', now(), now())`,
      [ids.channel, ids.org, ids.project, ids.team],
    )
    await pool.query(
      `INSERT INTO channel_members (id, channel_id, user_id, created_at) VALUES ($1, $2, $3, now())`,
      [randomUUID(), ids.channel, ids.user],
    )
    const rows: [string, string][] = [
      [ids.template, 'Template for preparing a client dossier in Dossiers/2026 with Company, Contacts and Open questions.'],
      [ids.exact, 'Prepare a client dossier for Horak Corp in the knowledge base.'],
      [ids.singleOverlap, 'Check deployment health before preparing release notes.'],
      [ids.irrelevant, 'Weekly status notes: Done, Next and Risks.'],
      [ids.archived, 'Client dossier archived in legacy vault.'],
    ]
    for (const [id, content] of rows) {
      await pool.query(
        `INSERT INTO thoughts (
           id, content, content_hash, embedding, owner_id, owner_type,
           audience_type, audience_id, organization_id, project_id, team_id,
           channel_id, visibility, sensitivity_tier, importance, metadata,
           embedding_model, dims, created_at, updated_at
         ) VALUES (
           $1, $2, $3, NULL, $4, 'agent', 'channel', $5, $6, $7, $8, $5,
           'channel', 'normal', 0.8, '{}'::jsonb, NULL, NULL, now(), now()
         )`,
        [id, content, `hash-${id}`, ids.agent, ids.channel, ids.org, ids.project, ids.team],
      )
    }

    const search = (query: string) => pool.query<{ id: string; lexical_match: boolean }>(
      `SELECT m.id, thought_lexical_matches(t.search_vector, $1) AS lexical_match
       FROM match_thoughts_in_scopes(
         NULL::vector, $1, $2::uuid, ARRAY['channel']::text[], ARRAY[$3::uuid],
         'channel'::"ThoughtAudienceType", $3::uuid, $4::uuid, 0.1, 10, $5::uuid
       ) m
       JOIN thoughts t ON t.id = m.id
       ORDER BY m.similarity DESC, m.created_at DESC`,
      [query, ids.org, ids.channel, ids.agent, ids.team],
    )

    // 1. Plain natural-language query naming a new client recalls the generalised template,
    //    ranks a strict full-AND hit first, and excludes 0- and 1-stem noise.
    const dossier = await search('Prepare a client dossier for Horak Corp')
    assert.equal(dossier.rows[0]?.id, ids.exact)
    assert.ok(dossier.rows.some((r) => r.id === ids.template && r.lexical_match))
    assert.ok(!dossier.rows.some((r) => r.id === ids.singleOverlap || r.id === ids.irrelevant))

    // 2. Explicit negation (-archived) is strictly respected and never relaxed.
    const negated = await search('client dossier -archived')
    assert.ok(!negated.rows.some((r) => r.id === ids.archived))
    assert.ok(negated.rows.some((r) => r.id === ids.template))

    // 3. Explicit quoted phrase is strictly respected and never relaxed.
    const phrase = await search('"legacy vault"')
    assert.deepEqual(phrase.rows.map((r) => r.id), [ids.archived])

    // 4. Absent UUID is never relaxed into hex fragments.
    const absentUuid = await search(randomUUID())
    assert.deepEqual(absentUuid.rows, [])
  } finally {
    await pool.query('DELETE FROM organizations WHERE id = $1', [ids.org])
    await pool.query('DELETE FROM users WHERE id = $1', [ids.user])
    await pool.end()
  }
})
