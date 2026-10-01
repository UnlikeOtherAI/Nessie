/** Explicit old-schema seeds for an exclusive pre100 upgrade database, never a serving backfill. */
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { type Client } from 'pg'
import { buildCanonicalAuditPayload, computeEntryHash, type AuditEntryInput } from '../../src/audit-chain.js'

export type HistoricalSeed = Readonly<{
  organizationId: string; userId: string; peerId: string
  teams: Readonly<Record<string, string>>; projects: Readonly<Record<string, string>>
  channels: Readonly<Record<string, string>>; threads: Readonly<Record<string, string>>
  messages: Readonly<Record<string, string>>; pages: Readonly<Record<string, string>>
  agents: Readonly<Record<string, string>>; bindings: Readonly<Record<string, string>>
  versions: Readonly<Record<string, string>>; auditIds: readonly string[]
  archivedBoardId: string; archivedTaskId: string
  tasks: Readonly<Record<string, string>>
  preserved: Readonly<Record<string, string>>
  personalTodoProducer: Readonly<{ name: string; checksum: string; expectedDigest: string }>
}>
const identifier = (value: string) => {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error('Unregistered seed identifier.')
  return '"' + value + '"'
}

export const seedOriginalHistoricalUpgrade = async (client: Client): Promise<HistoricalSeed> => {
  const database = (await client.query<{ name: string }>('SELECT current_database() AS name')).rows[0]?.name
  if (!database || !/^nessie_team_isolation_db_[a-zA-Z0-9_]+_upgrade$/.test(database)) {
    throw new Error('An exclusive old-schema upgrade fixture is required.')
  }
  const organizationId = randomUUID(), userId = randomUUID(), peerId = randomUUID()
  await client.query('INSERT INTO organizations(id,name,updated_at) VALUES($1,$2,now())',
    [organizationId, 'Owned historical upgrade'])
  for (const user of [userId, peerId]) await client.query(
    'INSERT INTO users(id,email,display_name,updated_at) VALUES($1,$2,$3,now())',
    [user, `${user}@historical-upgrade.invalid`, 'Local offline fixture'])
  const projects: Record<string, string> = {}, teams: Record<string, string> = {}
  const channels: Record<string, string> = {}, threads: Record<string, string> = {}
  const messages: Record<string, string> = {}, agents: Record<string, string> = {}
  const bindings: Record<string, string> = {}
  for (const tag of ['A', 'B', 'inverse', 'multiple', 'org_only', 'synthetic']) {
    projects[tag] = randomUUID()
    await client.query('INSERT INTO projects(id,organization_id,name,channel_root,updated_at) VALUES($1,$2,$3,$4,now())',
      [projects[tag], organizationId, `Original ${tag}`, tag === 'synthetic'])
  }
  for (const [tag, project, system] of [['A', 'A', false], ['B', 'B', false], ['inverse', 'inverse', false],
    ['multiple1', 'multiple', false], ['multiple2', 'multiple', false], ['synthetic', 'synthetic', true]] as const) {
    teams[tag] = randomUUID()
    await client.query('INSERT INTO teams(id,project_id,name,system_managed,updated_at) VALUES($1,$2,$3,$4,now())',
      [teams[tag], projects[project], `Original ${tag}`, system])
  }
  for (const tag of ['A', 'B']) await client.query('UPDATE projects SET team_id=$1 WHERE id=$2', [teams[tag], projects[tag]])
  for (const [tag, project, team] of [['A', 'A', 'A'], ['B', 'B', 'B'], ['inverse', 'inverse', 'inverse'],
    ['mixed', 'A', 'B'], ['org_only', 'org_only', 'A'], ['multiple', 'multiple', 'multiple1'],
    ['synthetic', 'synthetic', 'synthetic'], ['cache', 'A', 'A']] as const) {
    channels[tag] = randomUUID(); threads[tag] = randomUUID(); messages[tag] = randomUUID()
    await client.query('INSERT INTO channels(id,organization_id,project_id,team_id,label,slug,updated_at) VALUES($1,$2,$3,$4,$5,$6,now())',
      [channels[tag], organizationId, projects[project], teams[team], `Original ${tag}`, `upgrade-${randomUUID()}`])
    await client.query('INSERT INTO threads(id,channel_id,metadata,updated_at) VALUES($1,$2,$3,now())',
      [threads[tag], channels[tag], tag === 'cache' ? { unprovedSource: projects.B } : null])
    await client.query(`INSERT INTO messages(id,thread_id,user_id,role,content,metadata,reply_participant_ids)
      VALUES($1,$2,$3,'user',$4,NULL,ARRAY[]::uuid[])`,
      [messages[tag], threads[tag], userId, `Original message bytes ${tag}: český příběh — محفوظ`])
  }
  // Old local-installation ancestry, retained as evidence only; no hosted identity mirror.
  await client.query('INSERT INTO organization_members(id,organization_id,user_id,role) VALUES($1,$2,$3,\'owner\')',
    [randomUUID(), organizationId, userId])
  for (const tag of ['private', 'personal_assistant', 'broken_private']) {
    agents[tag] = randomUUID(); channels[tag] = randomUUID(); threads[tag] = randomUUID()
    messages[tag] = randomUUID(); bindings[tag] = randomUUID()
    const personal = tag === 'personal_assistant'
    await client.query(`INSERT INTO agents(id,organization_id,project_id,team_id,owner_user_id,name,
      visibility,agent_kind,system_managed,surface_policy,delegation_mode,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7::"AgentVisibility",$8::"AgentKind",$9,
       $10::"AgentSurfacePolicy",$11::"AgentDelegationMode",now())`,
    [agents[tag], organizationId, projects.A, teams.A, personal ? null : userId, `Original ${tag}`,
      personal ? 'team' : 'private', personal ? 'personal_assistant' : 'shared', personal,
      personal ? 'dm_only' : 'shared', personal ? 'act_as_requesting_user' : 'none'])
    const homeKey = personal ? `pa:${organizationId}:${userId}` : `agent:${organizationId}:${userId}:${agents[tag]}`
    await client.query(`INSERT INTO channels(id,organization_id,project_id,team_id,label,type,visibility,
      system_channel_type,dm_key,updated_at) VALUES($1,$2,$3,$4,$5,'dm','private',$6::"ChannelSystemType",$7,now())`,
    [channels[tag], organizationId, projects.A, teams.A, `Original ${tag}`, personal ? 'personal_assistant' : null, homeKey])
    await client.query('INSERT INTO channel_members(id,channel_id,user_id) VALUES($1,$2,$3)',
      [randomUUID(), channels[tag], userId])
    await client.query('INSERT INTO agent_bindings(id,agent_id,channel_id) VALUES($1,$2,$3)',
      [bindings[tag], agents[tag], channels[tag]])
    if (tag === 'broken_private') await client.query('UPDATE channels SET dm_key=$1 WHERE id=$2',
      [`agent:${organizationId}:${peerId}:${agents[tag]}`, channels[tag]])
    await client.query('INSERT INTO threads(id,channel_id,metadata,updated_at) VALUES($1,$2,NULL,now())',
      [threads[tag], channels[tag]])
    await client.query(`INSERT INTO messages(id,thread_id,user_id,role,content,metadata,reply_participant_ids)
      VALUES($1,$2,$3,'user',$4,NULL,ARRAY[]::uuid[])`,
    [messages[tag], threads[tag], userId, `Original owner-only history ${tag}`])
  }
  const pages: Record<string, string> = {}, versions: Record<string, string> = {}
  for (const [tag, project] of [['rooted', 'A'], ['rootless', 'org_only']] as const) {
    const space = randomUUID(); pages[tag] = randomUUID(); versions[tag] = randomUUID()
    await client.query(`INSERT INTO knowledge_spaces(id,organization_id,project_id,name,created_by,metadata,updated_at)
      VALUES($1,$2,$3,$4,$5,NULL,now())`, [space, organizationId, projects[project], `Original ${tag}`, userId])
    await client.query(`INSERT INTO knowledge_pages(id,space_id,organization_id,project_id,title,created_by,metadata,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,NULL,now())`, [pages[tag], space, organizationId, projects[project], `Original ${tag}`, userId])
    await client.query(`INSERT INTO knowledge_page_versions(id,page_id,version_number,body,author_type,author_id)
      VALUES($1,$2,1,$3,'user',$4)`, [versions[tag], pages[tag], `Original document bytes ${tag}: 日本語`, userId])
    await client.query('UPDATE knowledge_pages SET published_version_id=$1 WHERE id=$2', [versions[tag], pages[tag]])
  }
  // The native archive guard must stay in force while only ownership/state
  // sidecars are activated later. Create actual content before archiving it.
  const archivedBoardId = randomUUID(), archivedTaskId = randomUUID()
  await client.query(`INSERT INTO boards(id,organization_id,project_id,name,position,updated_at)
    VALUES($1,$2,$3,'Original archived history',0,now())`, [archivedBoardId, organizationId, projects.A])
  await client.query(`INSERT INTO tasks(id,organization_id,project_id,board_id,owner_user_id,title,detail,updated_at)
    VALUES($1,$2,$3,$4,$5,'Original archived ticket','Original archived bytes: český 日本語 محفوظ',now())`,
  [archivedTaskId, organizationId, projects.A, archivedBoardId, userId])
  const tasks: Record<string, string> = { default: archivedTaskId }
  for (const tag of ['nonempty', 'scalar', 'array', 'private', 'broken_parent', 'wrong_team']) {
    tasks[tag] = randomUUID()
    const agent = tag === 'private' ? agents.private : null
    const parent = tag === 'broken_parent' ? tasks.nonempty : null
    const project = tag === 'wrong_team' ? projects.B : projects.A
    if (tag === 'nonempty' || tag === 'scalar' || tag === 'array') {
      const value = tag === 'nonempty' ? { unprovedDefinition: randomUUID() } : tag === 'scalar' ? 'unproved' : ['unproved']
      await client.query(`INSERT INTO tasks(id,organization_id,project_id,board_id,owner_user_id,title,field_values,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,now())`,
      [tasks[tag], organizationId, project, archivedBoardId, userId, `Original ${tag} ticket`, JSON.stringify(value)])
    } else {
      // This is the actual schema default, with every original parent retained.
      await client.query(`INSERT INTO tasks(id,organization_id,project_id,board_id,owner_user_id,agent_id,parent_task_id,title,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,now())`,
      [tasks[tag], organizationId, project, archivedBoardId, userId, agent, parent, `Original ${tag} ticket`])
    }
  }
  await client.query('UPDATE boards SET archived_at=$2 WHERE id=$1',
    [archivedBoardId, new Date(Date.UTC(2026, 8, 20))])
  const auditIds: string[] = []
  let predecessor: string | null = null
  for (const [index, tag] of ['A', 'B', 'inverse', 'ambiguous', 'A'].entries()) {
    const id = randomUUID(), createdAt = new Date(Date.UTC(2026, 8, 20, 12, 0, 0, index))
    const projectId = projects[tag === 'ambiguous' ? 'A' : tag]!
    const input: AuditEntryInput = { organizationId, projectId,
      teamId: tag === 'inverse' ? null : tag === 'ambiguous' ? teams.synthetic! : teams[tag]!,
      actorType: 'user', actorId: userId, action: 'historical_fixture', resourceType: 'project', resourceId: projectId,
      outcome: 'success', metadata: tag === 'ambiguous' ? { unprovedSource: projects.B!,
        numbers: [1e-7, 1e-6, 1e20, 1e21, 1e23, 1.0000000000000001e18, Number.MIN_VALUE, Number.MAX_VALUE],
        '😀': 'český 日本語 محفوظ', '\uE000': '\n\t\b\f\r"\\' } : null, requestId: randomUUID() }
    const hash = computeEntryHash(buildCanonicalAuditPayload(input, { createdAt, prevHash: predecessor }))
    await client.query(`INSERT INTO audit_logs(id,organization_id,project_id,team_id,actor_type,actor_id,action,
      resource_type,resource_id,outcome,metadata,request_id,created_at,prev_hash,entry_hash)
      VALUES($1,$2,$3,$4,'user',$5,$6,$7,$8,'success',$9,$10,$11,$12,$13)`,
      [id, organizationId, projectId, input.teamId, userId, input.action, input.resourceType,
        input.resourceId, input.metadata, input.requestId, createdAt.toISOString(), predecessor, hash])
    predecessor = hash; auditIds.push(id)
  }
  const prechain = randomUUID(); auditIds.push(prechain)
  await client.query(`INSERT INTO audit_logs(id,organization_id,project_id,actor_type,actor_id,action,resource_type,
    outcome,request_id,created_at) VALUES($1,$2,$3,'user',$4,'pre_chain_fixture','project','success',$5,$6)`,
    [prechain, organizationId, projects.A, userId, randomUUID(), new Date(Date.UTC(2026, 8, 19)).toISOString()])
  const registry = JSON.parse(await readFile(new URL('../../scripts/lineage/snapshot-registry.json', import.meta.url), 'utf8')) as {
    models: Array<{ table: string; preservedColumns: string[]; keyColumns: string[] }>
  }
  const preserved: Record<string, string> = {}
  for (const table of ['projects', 'channels', 'threads', 'messages', 'knowledge_spaces', 'knowledge_pages',
    'knowledge_page_versions', 'audit_logs', 'agents', 'agent_bindings', 'channel_members', 'boards', 'tasks']) {
    const spec = registry.models.find((m) => m.table === table)!
    const result = await client.query<{ id: string; digest: string }>(`SELECT id::text,
      encode(digest((SELECT jsonb_object_agg(k,to_jsonb(t)->k) FROM unnest($1::text[]) k)::text,'sha256'),'hex') AS digest
      FROM ${identifier(table)} t`, [spec.preservedColumns])
    for (const row of result.rows) preserved[`${table}:${row.id}`] = row.digest
  }
  const fingerprint = createHash('sha256').update(JSON.stringify(preserved)).digest('hex')
  if (!/^[0-9a-f]{64}$/.test(fingerprint)) throw new Error('Original fixture fingerprint unavailable.')
  // The immutable main producer deliberately enables personal todos; record its sole old-field transition.
  const name = '20260930120000_personal_agent_todos'
  const producer = await readFile(new URL(`../../../../api/prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8')
  const agentColumns = registry.models.find((m) => m.table === 'agents')!.preservedColumns
  const expected = await client.query<{ digest: string; wasDisabled: boolean }>(`SELECT NOT t.todos_enabled AS "wasDisabled",
    encode(digest((SELECT jsonb_object_agg(k,(to_jsonb(t)||jsonb_build_object('todos_enabled',true))->k)
      FROM unnest($2::text[]) k)::text,'sha256'),'hex') AS digest FROM agents t WHERE id=$1`,
  [agents.personal_assistant, agentColumns])
  if (expected.rows[0]?.wasDisabled !== true) throw new Error('The genuine old personal todo default differs.')
  const personalTodoProducer = Object.freeze({ name, checksum: createHash('sha256').update(producer).digest('hex'),
    expectedDigest: expected.rows[0].digest })
  return Object.freeze({ organizationId, userId, peerId, teams, projects, channels, threads,
    messages, pages, versions, agents, bindings, auditIds, archivedBoardId, archivedTaskId, tasks, preserved,
    personalTodoProducer })
}
