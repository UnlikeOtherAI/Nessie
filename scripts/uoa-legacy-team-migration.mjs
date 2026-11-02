import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { PrismaClient, Prisma } from '@prisma/client'
import { inventoryUoaSavedAuthorities } from './uoa-authority-source-inventory.mjs'

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const quote = value => `"${value.replaceAll('"', '""')}"`
const validateScope = scope => {
  if (!scope || Object.keys(scope).sort().join(',') !== 'externalOrgId,externalTeamId,legacyTeamId,organizationId,targetTeamId'
    || ['organizationId', 'legacyTeamId', 'targetTeamId'].some(key => !uuid.test(scope[key]))
    || ['externalOrgId', 'externalTeamId'].some(key => typeof scope[key] !== 'string'
      || !scope[key] || scope[key].length > 200 || scope[key] !== scope[key].trim())
    || scope.legacyTeamId === scope.targetTeamId) throw new Error('EXPLICIT_LEGACY_TEAM_MAPPING_REQUIRED')
}
const containsId = (value, id) => typeof value === 'string' ? value === id
  : Array.isArray(value) ? value.some(item => containsId(item, id))
    : value !== null && typeof value === 'object' ? Object.values(value).some(item => containsId(item, id)) : false

// Discover actual constraints, including compound keys and future referencing tables.
const foreignKeys = (db, table) => db.$queryRaw`
  SELECT DISTINCT n.nspname AS schema, c.relname AS relation, a.attname AS "column"
  FROM pg_constraint f JOIN pg_class c ON c.oid=f.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  CROSS JOIN LATERAL unnest(f.conkey, f.confkey) AS keys(source, target)
  JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=keys.source
  JOIN pg_attribute target ON target.attrelid=f.confrelid AND target.attnum=keys.target
  WHERE f.contype='f' AND f.confrelid=to_regclass(${table}) AND target.attname='id'
  ORDER BY schema, relation, "column"`
const referenceCounts = async (db, columns, ids) => {
  if (!ids.length) return []
  const result = []
  for (const column of columns) {
    const relation = `${quote(column.schema)}.${quote(column.relation)}`
    const rows = await db.$queryRawUnsafe(`SELECT count(*)::int AS count FROM ${relation}
      WHERE ${quote(column.column)}::text = ANY($1::text[])`, ids)
    if (rows[0].count) result.push({ ...column, count: rows[0].count })
  }
  return result
}
const channelState = async (db, ids) => {
  const channels = await db.channel.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } })
  const grants = await db.channelMember.findMany({ where: { channelId: { in: ids } }, orderBy: { id: 'asc' } })
  return { channels: channels.map(({ teamId: _team, ...row }) => ({ id: row.id, digest: digest(row) })),
    grants: grants.map(row => ({ id: row.id, digest: digest(row) })) }
}

/** No profile values or captured authority JSON leave this read-only report. */
export const inventoryLegacyUoaTeam = async (db, scope) => {
  validateScope(scope)
  const conflicts = []
  const conflict = (code, id = scope.legacyTeamId) => conflicts.push({ code, id })
  const organization = await db.organization.findUnique({ where: { id: scope.organizationId },
    select: { id: true, externalOrgId: true } })
  const source = await db.team.findUnique({ where: { id: scope.legacyTeamId }, select: {
    id: true, externalOrgId: true, externalTeamId: true, systemManaged: true, organizationWide: true,
    project: { select: { id: true, teamId: true, organizationId: true, deletedAt: true, channelRoot: true } },
  } })
  const target = await db.team.findUnique({ where: { id: scope.targetTeamId }, select: {
    id: true, externalOrgId: true, externalTeamId: true, systemManaged: true, organizationWide: true,
    project: { select: { organizationId: true } },
  } })
  if (organization?.externalOrgId !== scope.externalOrgId) conflict('ORGANIZATION_BINDING_MISMATCH', scope.organizationId)
  if (!source || source.project.organizationId !== scope.organizationId) conflict('LEGACY_TEAM_SCOPE_MISMATCH')
  if (source && (source.externalOrgId !== null || source.externalTeamId !== null
    || source.systemManaged || source.organizationWide)) conflict('LEGACY_TEAM_NOT_ORPHAN_BOOTSTRAP')
  if (!target || target.project.organizationId !== scope.organizationId || target.externalOrgId !== scope.externalOrgId
    || target.externalTeamId !== scope.externalTeamId || target.systemManaged || target.organizationWide) {
    conflict('TARGET_UOA_TEAM_MISMATCH', scope.targetTeamId)
  }
  if (source && (source.project.teamId !== scope.targetTeamId || source.project.channelRoot
    || source.project.deletedAt !== null)) conflict('ANCHOR_PROJECT_OWNER_MISMATCH', source.project.id)
  const channels = await db.channel.findMany({ where: { teamId: scope.legacyTeamId }, orderBy: { id: 'asc' },
    select: { id: true, projectId: true, organizationId: true, type: true, systemChannelType: true,
      dmKey: true, dashboardId: true, decisionPolicyAuthorizer: true } })
  for (const row of channels) {
    if (row.organizationId !== scope.organizationId || row.projectId !== source?.project.id
      || row.type !== 'standard' || row.systemChannelType !== null || row.dmKey !== null || row.dashboardId !== null) {
      conflict('CHANNEL_NOT_EMPTY_STANDARD_PROJECT_ROOM', row.id)
    }
    if (containsId(row.decisionPolicyAuthorizer, scope.legacyTeamId)) conflict('CHANNEL_ORIGINAL_TEAM_REFERENCE', row.id)
  }
  const channelIds = channels.map(row => row.id)
  const threads = await db.thread.findMany({ where: { channelId: { in: channelIds } },
    select: { id: true, channelId: true }, orderBy: { id: 'asc' } })
  const [teamKeys, channelKeys, threadKeys] = await Promise.all([
    foreignKeys(db, 'teams'), foreignKeys(db, 'channels'), foreignKeys(db, 'threads'),
  ])
  const [teamReferences, channelReferences, threadReferences] = await Promise.all([
    referenceCounts(db, teamKeys, [scope.legacyTeamId]), referenceCounts(db, channelKeys, channelIds),
    referenceCounts(db, threadKeys, threads.map(row => row.id)),
  ])
  const schema = (await db.$queryRaw`SELECT current_schema() AS name`)[0].name
  for (const ref of teamReferences) {
    if (ref.schema !== schema || !['channels', 'team_members'].includes(ref.relation) || ref.column !== 'team_id') {
      conflict('UNSUPPORTED_TEAM_REFERENCE', `${ref.schema}.${ref.relation}.${ref.column}`)
    }
  }
  for (const ref of channelReferences) {
    if (ref.schema !== schema || !['channel_members', 'threads'].includes(ref.relation) || ref.column !== 'channel_id') {
      conflict('UNSUPPORTED_CHANNEL_REFERENCE', `${ref.schema}.${ref.relation}.${ref.column}`)
    }
  }
  for (const ref of threadReferences) conflict('NONEMPTY_CHANNEL_THREAD', `${ref.schema}.${ref.relation}.${ref.column}`)
  // Team hints without FKs must not silently survive pointing at a deleted team.
  const looseColumns = await db.$queryRaw`
    SELECT n.nspname AS schema, c.relname AS relation, a.attname AS "column"
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=current_schema() AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
      AND a.attname ~ '(^|_)team_id$'
      AND NOT EXISTS (SELECT 1 FROM pg_constraint f WHERE f.contype='f' AND f.conrelid=c.oid
        AND a.attnum=ANY(f.conkey) AND f.confrelid='teams'::regclass)
    ORDER BY schema, relation, "column"`
  const looseReferences = await referenceCounts(db, looseColumns, [scope.legacyTeamId])
  for (const ref of looseReferences) conflict('UNSUPPORTED_LOOSE_TEAM_REFERENCE', `${ref.schema}.${ref.relation}.${ref.column}`)
  const memberships = await db.teamMember.findMany({ where: { teamId: scope.legacyTeamId },
    select: { id: true, userId: true, role: true, user: { select: { uoaSub: true, passwordHash: true } } }, orderBy: { id: 'asc' } })
  for (const row of memberships) {
    if (!row.user.uoaSub) conflict('LOCAL_MEMBERSHIP_ON_BOUND_TEAM', row.id)
    if (row.user.passwordHash) conflict('LOCAL_CREDENTIAL_ON_MEMBER', row.id)
  }
  const savedAuthorities = await inventoryUoaSavedAuthorities(db, [scope.organizationId], { referencedTeamId: scope.legacyTeamId })
  for (const row of savedAuthorities) if (row.referencesTeam) conflict('SAVED_ORIGINAL_TEAM_REFERENCE', row.id)
  const queued = await db.$queryRaw`
    SELECT id, payload FROM queue_jobs WHERE jsonb_path_exists(payload,
      '$.** ? (@ == $subject)', jsonb_build_object('subject', ${scope.legacyTeamId}::text)) ORDER BY id`
  for (const row of queued) conflict('QUEUED_TEAM_REFERENCE', row.id)
  // Other scoped custody/continuation JSON may predate the domain inventory.
  // Exact stable-id matches are conservative refusals, never rewritten scope.
  const jsonColumns = await db.$queryRaw`
    SELECT n.nspname AS schema, c.relname AS relation, a.attname AS "column"
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=current_schema() AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
      AND a.atttypid IN ('jsonb'::regtype, 'json'::regtype)
      AND EXISTS (SELECT 1 FROM pg_attribute o WHERE o.attrelid=c.oid AND o.attname='organization_id' AND NOT o.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute pk WHERE pk.attrelid=c.oid AND pk.attname='id' AND NOT pk.attisdropped)
    ORDER BY schema, relation, "column"`
  const scopedJsonReferences = []
  for (const column of jsonColumns) {
    const rows = await db.$queryRawUnsafe(`SELECT id::text AS id, ${quote(column.column)} AS value
      FROM ${quote(column.schema)}.${quote(column.relation)} WHERE organization_id=$1::uuid
      AND jsonb_path_exists(${quote(column.column)}::jsonb, '$.** ? (@ == $subject)',
        jsonb_build_object('subject', $2::text)) ORDER BY id`, scope.organizationId, scope.legacyTeamId)
    for (const row of rows) {
      scopedJsonReferences.push({ ...column, id: row.id, digest: digest(row.value) })
      conflict('SAVED_SCOPED_TEAM_REFERENCE', row.id)
    }
  }
  const projectGrants = source ? await db.projectMember.findMany({ where: { projectId: source.project.id }, orderBy: { id: 'asc' } }) : []
  const preservation = await channelState(db, channelIds)
  const report = { version: 1, scope, organization, source, target,
    channels: channels.map(({ decisionPolicyAuthorizer: _proof, ...row }) => row), threads,
    memberships: memberships.map(row => ({ id: row.id, userId: row.userId, hasUoaSubject: Boolean(row.user.uoaSub), digest: digest(row) })),
    catalogDigest: digest({ teamKeys, channelKeys, threadKeys, looseColumns, jsonColumns }),
    teamReferences, channelReferences, threadReferences, looseReferences,
    savedAuthorities, scopedJsonReferences, queuedReferences: queued.map(row => ({ id: row.id, digest: digest(row.payload) })),
    preserve: { ...preservation, projectGrants: projectGrants.map(row => ({ id: row.id, digest: digest(row) })) },
    conflicts: conflicts.sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id)) }
  return { ...report, digest: digest(report) }
}

export const applyLegacyUoaTeamMigration = async (prisma, scope, reviewedDigest) => {
  validateScope(scope)
  if (!/^[a-f0-9]{64}$/.test(reviewedDigest ?? '')) throw new Error('REVIEWED_DIGEST_REQUIRED')
  return prisma.$transaction(async db => {
    await db.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'")
    await db.$queryRaw`SELECT id FROM teams WHERE id IN (${scope.legacyTeamId}::uuid, ${scope.targetTeamId}::uuid) ORDER BY id FOR UPDATE`
    await db.$queryRaw`SELECT id FROM projects WHERE id=(SELECT project_id FROM teams WHERE id=${scope.legacyTeamId}::uuid) FOR UPDATE`
    await db.$queryRaw`SELECT id FROM channels WHERE team_id=${scope.legacyTeamId}::uuid ORDER BY id FOR UPDATE`
    const before = await inventoryLegacyUoaTeam(db, scope)
    if (before.digest !== reviewedDigest) throw new Error('REVIEWED_INVENTORY_CHANGED')
    if (before.conflicts.length) throw new Error('LEGACY_TEAM_MAPPING_CONFLICT')
    const ids = before.channels.map(row => row.id)
    if (ids.length) await db.$executeRaw(Prisma.sql`UPDATE channels SET team_id=${scope.targetTeamId}::uuid
      WHERE id IN (${Prisma.join(ids.map(id => Prisma.sql`${id}::uuid`))}) AND team_id=${scope.legacyTeamId}::uuid`)
    await db.teamMember.deleteMany({ where: { teamId: scope.legacyTeamId } })
    await db.team.delete({ where: { id: scope.legacyTeamId } })
    const after = await channelState(db, ids)
    if (JSON.stringify(after) !== JSON.stringify({ channels: before.preserve.channels, grants: before.preserve.grants })) {
      throw new Error('CHANNEL_CONTENT_OR_GRANTS_CHANGED')
    }
    const projectGrants = await db.projectMember.findMany({ where: { projectId: before.source.project.id }, orderBy: { id: 'asc' } })
    if (JSON.stringify(projectGrants.map(row => ({ id: row.id, digest: digest(row) })))
      !== JSON.stringify(before.preserve.projectGrants)) throw new Error('PROJECT_GRANTS_CHANGED')
    const authorities = await inventoryUoaSavedAuthorities(db, [scope.organizationId], { referencedTeamId: scope.legacyTeamId })
    if (JSON.stringify(authorities) !== JSON.stringify(before.savedAuthorities)) throw new Error('ORIGINAL_AUTHORITIES_CHANGED')
    return { beforeDigest: before.digest, scope, movedChannelIds: ids,
      removedMembershipIds: before.memberships.map(row => row.id), preservedChannelGrantIds: after.grants.map(row => row.id) }
  }, { isolationLevel: 'Serializable', timeout: 60_000 })
}

const main = async () => {
  const keys = { 'organization-id': 'organizationId', 'legacy-team-id': 'legacyTeamId',
    'target-team-id': 'targetTeamId', 'uoa-organization-id': 'externalOrgId', 'uoa-team-id': 'externalTeamId' }
  const args = process.argv.slice(2), scope = {}
  let apply = false, reviewedDigest
  for (const arg of args) {
    if (arg === '--apply') { apply = true; continue }
    const match = /^--([^=]+)=(.+)$/.exec(arg)
    if (!match) throw new Error('UNKNOWN_MIGRATION_ARGUMENT')
    if (match[1] === 'reviewed-digest' && reviewedDigest === undefined) reviewedDigest = match[2]
    else if (keys[match[1]] && scope[keys[match[1]]] === undefined) scope[keys[match[1]]] = match[2]
    else throw new Error('UNKNOWN_OR_DUPLICATE_MIGRATION_ARGUMENT')
  }
  validateScope(scope)
  const prisma = new PrismaClient()
  try {
    const report = apply ? await applyLegacyUoaTeamMigration(prisma, scope, reviewedDigest)
      : await prisma.$transaction(async db => {
        await db.$executeRaw`SET TRANSACTION READ ONLY`
        return inventoryLegacyUoaTeam(db, scope)
      }, { isolationLevel: 'RepeatableRead', timeout: 60_000 })
    console.log(JSON.stringify(report, null, 2))
    if (report.conflicts?.length) process.exitCode = 2
  } finally { await prisma.$disconnect() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : 'LEGACY_TEAM_MIGRATION_FAILED'); process.exitCode = 1 })
}
