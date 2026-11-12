import { personDmParticipantIds, personDmKey, legacySelfDmKey, isGroupDmKey, parsePrivateAgentHomeKey,
  parseSharedAgentDmKey, parseSystemHomeKey, externalAgentProductSlugOf } from '../packages/schemas/dist/index.js'
import { createHash, randomUUID } from 'node:crypto'
import { writeAuditEntryInTransaction } from '../packages/db/dist/index.js'
import { pathToFileURL } from 'node:url'
import { PrismaClient, Prisma } from '@prisma/client'
import { inventoryUoaSavedAuthorities } from './uoa-authority-source-inventory.mjs'

// Reviewed canonical readers; apply still requires an unchanged, conflict-free inventory.
export const UOA_AUTHORITY_READER_VERSION = 1
const ownKeys = ['teamIds', 'teamRoles', 'orgRole']
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const textDigest = value => createHash('sha256').update(value).digest('hex')
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Structural room keys only; never inspect a participant's profile or the old label. */
const productAgentDm = row => Boolean(row.dmKey && (parsePrivateAgentHomeKey(row.dmKey)
  || parseSharedAgentDmKey(row.dmKey) || parseSystemHomeKey(row.dmKey) || externalAgentProductSlugOf(row.dmKey)))
const genericHumanDmLabel = row => {
  if (!row.dmKey || productAgentDm(row)) return null
  if (isGroupDmKey(row.dmKey)) {
    const parts = row.dmKey.split(':')
    return parts[0] === row.organizationId && parts[1] === row.teamId && parts.indexOf('agents') > 3
      ? 'Private chat' : null
  }
  const people = personDmParticipantIds(row.dmKey)
  if (people && row.teamId && row.dmKey === personDmKey({ organizationId: row.organizationId,
    teamId: row.teamId, userIds: people })) return 'Direct Message'
  if (row.teamId && row.members.length === 1 && row.dmKey === legacySelfDmKey({
    organizationId: row.organizationId, teamId: row.teamId, userId: row.members[0].userId,
  })) return 'Direct Message'
  return null
}

/** The report contains stable references, presence bits and reason codes, never profile values. */
export const inventoryUoaAuthority = async (db, scope) => {
  const ids = [...new Set(scope.organizationIds ?? [])].sort()
  if ((!scope.all && ids.length === 0) || (scope.all && ids.length > 0)
    || ids.length > 1000 || ids.some(id => !uuid.test(id))) throw new Error('EXPLICIT_UOA_SCOPE_REQUIRED')
  const organizations = await db.organization.findMany({
    where: scope.all ? { externalOrgId: { not: null } } : { id: { in: ids } },
    select: { id: true, externalOrgId: true, name: true }, orderBy: { id: 'asc' },
  })
  const organizationIds = organizations.map(row => row.id)
  const savedAuthorities = await inventoryUoaSavedAuthorities(db, organizationIds)
  const [teams, memberships, users, links, projectGrants, channelGrants, teamReferences, directMessages,
    deepCrmApprovals, callEvents, missedCalls, membershipDependents, boardIdentityLinks, commsAuthorLabels] = await Promise.all([
    db.team.findMany({ where: { project: { organizationId: { in: organizationIds } } },
      select: { id: true, externalOrgId: true, externalTeamId: true, name: true, organizationWide: true,
        systemManaged: true, project: { select: { organizationId: true } } }, orderBy: { id: 'asc' } }),
    db.organizationMember.findMany({ where: { organizationId: { in: organizationIds } },
      select: { id: true, organizationId: true, userId: true, role: true, deactivatedAt: true,
        user: { select: { uoaSub: true } } }, orderBy: { id: 'asc' } }),
    db.user.findMany({ where: { uoaSub: { not: null }, ...(scope.all ? {} : {
      OR: [
        { organizationMembers: { some: { organizationId: { in: organizationIds } } } },
        { teamMembers: { some: { team: { project: { organizationId: { in: organizationIds } } } } } },
        { projectMembers: { some: { project: { organizationId: { in: organizationIds } } } } },
        { channelMembers: { some: { channel: { organizationId: { in: organizationIds } } } } },
        { productAccountLinks: { some: { organizationId: { in: organizationIds } } } },
      ] }) },
      select: { id: true, uoaSub: true, email: true, displayName: true, avatarUrl: true,
        avatarAttachmentId: true, pronouns: true, passwordHash: true }, orderBy: { id: 'asc' } }),
    db.productAccountLink.findMany({ where: { organizationId: { in: organizationIds },
      product: { authMode: { in: ['uoa_sso', 'oauth_mcp', 'local_mcp'] },
        pluginManifestRef: { startsWith: 'first-party/' } } },
      select: { id: true, uoaSub: true, userId: true, metadata: true,
        user: { select: { uoaSub: true } } }, orderBy: { id: 'asc' } }),
    db.projectMember.findMany({ where: { project: { organizationId: { in: organizationIds } } },
      select: { id: true }, orderBy: { id: 'asc' } }),
    db.channelMember.findMany({ where: { channel: { organizationId: { in: organizationIds } } },
      select: { id: true }, orderBy: { id: 'asc' } }),
    db.teamMember.findMany({ where: { team: { project: { organizationId: { in: organizationIds } } } },
      select: { id: true, teamId: true, userId: true, role: true, user: { select: { uoaSub: true } } }, orderBy: { id: 'asc' } }),
    db.channel.findMany({ where: { organizationId: { in: organizationIds }, type: 'dm',
      systemChannelType: null, organization: { externalOrgId: { not: null } } },
    select: { id: true, organizationId: true, teamId: true, dmKey: true, label: true,
      members: { select: { userId: true } } }, orderBy: { id: 'asc' } }),
    db.approvalRequest.findMany({ where: { organizationId: { in: organizationIds },
      organization: { externalOrgId: { not: null } }, action: 'deepcrm.tool.continue' },
      select: { id: true, organizationId: true, context: true }, orderBy: { id: 'asc' } }),
    db.realtimeEvent.findMany({ where: { organizationId: { in: organizationIds },
      eventType: { in: ['call.incoming', 'call.updated'] } },
      select: { id: true, organizationId: true, eventType: true, payload: true }, orderBy: { id: 'asc' } }),
    db.message.findMany({ where: { thread: { channel: { organizationId: { in: organizationIds } } },
      metadata: { path: ['kind'], equals: 'call_missed' } },
      select: { id: true, content: true }, orderBy: { id: 'asc' } }),
    db.$queryRaw`SELECT conname AS name, conrelid::regclass::text AS relation
      FROM pg_constraint WHERE contype = 'f'
        AND confrelid IN ('organization_members'::regclass, 'team_members'::regclass)
      ORDER BY conname`,
    db.boardSourceIdentityLink.findMany({ where: { organizationId: { in: organizationIds },
      organization: { externalOrgId: { not: null } } },
      select: { id: true, externalDisplayName: true }, orderBy: { id: 'asc' } }),
    organizationIds.length ? db.$queryRaw(Prisma.sql`SELECT message.id, message.author_user_id AS "userId", message.author_label AS label
      FROM comms_messages message JOIN comms_conversations conversation ON conversation.id=message.conversation_id
      JOIN users person ON person.id=message.author_user_id
      WHERE conversation.organization_id IN (${Prisma.join(organizationIds.map(id => Prisma.sql`${id}::uuid`))})
        AND person.uoa_sub IS NOT NULL AND message.author_agent_id IS NULL ORDER BY message.id`) : [],
  ])
  const conflicts = []
  const conflict = (code, id) => conflicts.push({ code, id })
  for (const row of membershipDependents) conflict('MEMBERSHIP_REFERENCE_MIGRATION_REQUIRED', row.name)
  for (const id of ids) if (!organizations.some(row => row.id === id)) conflict('ORGANISATION_MISSING', id)
  const orgById = new Map(organizations.map(row => [row.id, row]))
  for (const row of organizations) if (!row.externalOrgId) conflict('ORGANISATION_UNBOUND', row.id)
  for (const row of teams) {
    if (!row.externalTeamId && !row.systemManaged) conflict('TEAM_UNBOUND', row.id)
    if (row.externalTeamId && row.externalOrgId !== orgById.get(row.project.organizationId)?.externalOrgId) {
      conflict('TEAM_ORGANISATION_CONFLICT', row.id)
    }
  }
  for (const row of directMessages) if (row.members.length && !productAgentDm(row) && !genericHumanDmLabel(row)) {
    conflict('HUMAN_DM_KEY_UNCLASSIFIED', row.id)
  }
  for (const row of memberships) if (!row.user.uoaSub) conflict('PRINCIPAL_UNBOUND', row.id)
  for (const row of teamReferences) if (!row.user.uoaSub) conflict('TEAM_PRINCIPAL_UNBOUND', row.id)
  for (const row of users) if (row.passwordHash !== null) conflict('LOCAL_CREDENTIAL_ON_UOA_PRINCIPAL', row.id)
  for (const row of links) if (row.uoaSub !== row.user.uoaSub) conflict('PRODUCT_SUBJECT_CONFLICT', row.id)
  for (const row of deepCrmApprovals) {
    const card = row.context?.deepCrm
    if (!card || typeof card !== 'object' || Array.isArray(card)
      || !uuid.test(card.requesterUserId ?? '') || !uuid.test(card.teamId ?? '')
      || !teams.some(team => team.id === card.teamId && team.project.organizationId === row.organizationId)) {
      conflict('DEEPCRM_CONTEXT_UNCLASSIFIED', row.id)
    }
  }
  for (const row of callEvents) {
    const payload = row.payload, data = payload?.data
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || payload.event !== row.eventType || !data || typeof data !== 'object' || Array.isArray(data)
      || !uuid.test(data.callId ?? '') || !uuid.test(data.channelId ?? '')
      || !Number.isSafeInteger(data.revision) || data.revision < 0) conflict('CALL_EVENT_UNCLASSIFIED', String(row.id))
  }
  const report = {
    version: 1, membershipDependents, savedAuthorities, scope: { all: scope.all === true, organizationIds },
    organizations: organizations.map(row => ({ id: row.id, externalOrgId: row.externalOrgId, hasName: row.name !== null })),
    teams: teams.map(row => ({ id: row.id, externalOrgId: row.externalOrgId, externalTeamId: row.externalTeamId,
      organizationId: row.project.organizationId, systemManaged: row.systemManaged,
      hasName: row.name !== null, organizationWide: row.organizationWide })),
    principals: users.map(row => ({ id: row.id, subject: row.uoaSub,
      ownedFieldsPresent: ['email', 'displayName', 'avatarUrl', 'avatarAttachmentId', 'pronouns']
        .filter(key => row[key] !== null), hasLocalCredential: row.passwordHash !== null })),
    tenancyReferences: memberships.map(row => ({ id: row.id, userId: row.userId,
      organizationId: row.organizationId, hasRole: row.role !== null, hasStatus: row.deactivatedAt !== null })),
    teamReferences: teamReferences.map(row => ({ id: row.id, teamId: row.teamId, userId: row.userId,
      hasRole: row.role !== null })),
    directMessages: directMessages.flatMap(row => {
      const label = genericHumanDmLabel(row)
      return label ? [{ id: row.id, label, labelDigest: textDigest(row.label), needsNormalization: row.label !== label }] : []
    }),
    callEvents: callEvents.map(row => ({ id: String(row.id), organizationId: row.organizationId,
      eventType: row.eventType, copiedFieldsPresent: (row.eventType === 'call.incoming'
        ? ['caller', 'channelName', 'meetingUri', 'expiresAt'] : ['meetingUri'])
        .filter(key => row.payload?.data && Object.hasOwn(row.payload.data, key)) })),
    missedCalls: missedCalls.map(row => ({ id: row.id, contentDigest: textDigest(row.content), needsNormalization: row.content !== 'Missed call' })),
    boardIdentityLinks: boardIdentityLinks.map(row => ({ id: row.id,
      hasCopiedDisplayName: row.externalDisplayName !== null })),
    commsAuthorLabels: commsAuthorLabels.map(row => ({ id: row.id, userId: row.userId,
      hasCopiedLabel: row.label !== null, labelDigest: row.label === null ? null : digest(row.label) })),
    productLinks: links.map(row => ({ id: row.id, copiedKeys: ownKeys.filter(key =>
      row.metadata && typeof row.metadata === 'object' && key in row.metadata) })),
    deepCrmApprovals: deepCrmApprovals.map(row => ({ id: row.id, organizationId: row.organizationId,
      copiedFieldsPresent: ['requesterName', 'teamName'].filter(key => row.context?.deepCrm?.[key] != null) })),
    preserve: { projectGrants: projectGrants.map(row => row.id), channelGrants: channelGrants.map(row => row.id),
      directMessages: directMessages.map(row => row.id), deepCrmApprovals: deepCrmApprovals.map(row => row.id),
      callEvents: callEvents.map(row => String(row.id)), missedCalls: missedCalls.map(row => row.id),
      boardIdentityLinks: boardIdentityLinks.map(row => row.id),
      commsHumanMessages: commsAuthorLabels.map(row => row.id),
      savedAuthorities: savedAuthorities.map(({ kind, id, referenceDigest }) => ({ kind, id, referenceDigest })) },
    conflicts: conflicts.sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id)),
  }
  return { ...report, digest: digest(report) }
}

/** No mappings, account adoption or product grant deletion occurs in the cutover. */
export const applyUoaAuthorityCutover = async (prisma, scope, reviewedDigest, options = {}) => {
  if ((options.readerVersion ?? UOA_AUTHORITY_READER_VERSION) !== 1) throw new Error('UOA_READERS_NOT_READY')
  if (!/^[a-f0-9]{64}$/.test(reviewedDigest ?? '')) throw new Error('REVIEWED_INVENTORY_DIGEST_REQUIRED')
  return prisma.$transaction(async db => {
    const before = await inventoryUoaAuthority(db, scope)
    if (before.digest !== reviewedDigest) throw new Error('INVENTORY_CHANGED')
    if (before.conflicts.length > 0) throw new Error('INVENTORY_CONFLICTS')
    const orgIds = before.scope.organizationIds
    const userIds = before.principals.map(row => row.id)
    const teamIds = before.teams.filter(row => row.externalTeamId !== null).map(row => row.id)
    await db.user.updateMany({ where: { id: { in: userIds }, uoaSub: { not: null } },
      data: { email: null, displayName: null, avatarUrl: null, avatarAttachmentId: null, pronouns: null } })
    await db.organization.updateMany({ where: { id: { in: orgIds }, externalOrgId: { not: null } }, data: { name: null } })
    await db.team.updateMany({ where: { id: { in: teamIds } }, data: { name: null, organizationWide: false } })
    for (const row of before.directMessages.filter(item => item.needsNormalization)) {
      await db.$executeRaw`SELECT normalize_uoa_copied_label('channels', ${row.id}::uuid,
        ${row.labelDigest}, ${row.label}, ${reviewedDigest})`
    }
    await db.teamMember.deleteMany({ where: { team: { project: { organizationId: { in: orgIds } } } } })
    await db.organizationMember.deleteMany({ where: { organizationId: { in: orgIds } } })
    const boardIdentityLinkIds = before.boardIdentityLinks.filter(row => row.hasCopiedDisplayName).map(row => row.id)
    if (boardIdentityLinkIds.length) await db.boardSourceIdentityLink.updateMany({
      where: { id: { in: boardIdentityLinkIds }, organizationId: { in: orgIds },
        organization: { externalOrgId: { not: null } } }, data: { externalDisplayName: null },
    })
    const commsAuthorIds = before.commsAuthorLabels.filter(row => row.hasCopiedLabel).map(row => row.id)
    if (commsAuthorIds.length) await db.commsMessage.updateMany({ where: {
      id: { in: commsAuthorIds }, authorAgentId: null,
      conversation: { organizationId: { in: orgIds } },
    }, data: { authorLabel: null } })
    for (const row of before.callEvents.filter(item => item.copiedFieldsPresent.length)) {
      if (row.eventType === 'call.incoming') await db.$executeRaw(Prisma.sql`
        UPDATE realtime_events SET payload = jsonb_set(payload, '{data}',
          jsonb_build_object('callId', payload #> '{data,callId}',
            'channelId', payload #> '{data,channelId}', 'revision', payload #> '{data,revision}'))
        WHERE id = ${BigInt(row.id)} AND organization_id IN (${Prisma.join(orgIds.map(id => Prisma.sql`${id}::uuid`))})
      `)
      else await db.$executeRaw(Prisma.sql`
        UPDATE realtime_events SET payload = payload #- '{data,meetingUri}'
        WHERE id = ${BigInt(row.id)} AND organization_id IN (${Prisma.join(orgIds.map(id => Prisma.sql`${id}::uuid`))})
      `)
    }
    const missedIds = before.missedCalls.filter(row => row.needsNormalization).map(row => row.id)
    for (const row of before.missedCalls.filter(item => item.needsNormalization)) {
      await db.$executeRaw`SELECT normalize_uoa_copied_label('messages', ${row.id}::uuid,
        ${row.contentDigest}, 'Missed call', ${reviewedDigest})`
    }
    const approvalIds = before.deepCrmApprovals.filter(row => row.copiedFieldsPresent.length).map(row => row.id)
    if (approvalIds.length) await db.$executeRaw(Prisma.sql`
      UPDATE approval_requests SET context = jsonb_set(jsonb_set(context,
        '{deepCrm,requesterName}', 'null'::jsonb), '{deepCrm,teamName}', 'null'::jsonb)
      WHERE id IN (${Prisma.join(approvalIds.map(id => Prisma.sql`${id}::uuid`))})
    `)
    if (orgIds.length) await db.$executeRaw(Prisma.sql`
      UPDATE product_account_links SET metadata_json = metadata_json - 'teamIds' - 'teamRoles' - 'orgRole'
      WHERE organization_id IN (${Prisma.join(orgIds.map(id => Prisma.sql`${id}::uuid`))})
        AND product_slug IN (SELECT slug FROM integrated_products
          WHERE plugin_manifest_ref LIKE 'first-party/%' AND auth_mode::text IN ('uoa_sso', 'oauth_mcp', 'local_mcp'))
    `)
    const after = await inventoryUoaAuthority(db, scope)
    if (JSON.stringify(before.preserve) !== JSON.stringify(after.preserve)) throw new Error('PRODUCT_GRANTS_CHANGED')
    if (missedIds.length || before.directMessages.some(row => row.needsNormalization)) {
      for (const organizationId of orgIds) await writeAuditEntryInTransaction(db, {
        organizationId, actorType: 'system', actorId: 'uoa-authority-cutover',
        action: 'organization.identity_labels_normalized', resourceType: 'uoa_authority_cutover',
        resourceId: organizationId, outcome: 'success', requestId: randomUUID(),
        metadata: { reviewedDigest, afterDigest: after.digest },
      })
    }
    return { beforeDigest: before.digest, afterDigest: after.digest, scope: after.scope,
      counts: { principals: userIds.length, organizations: orgIds.length, teams: teamIds.length,
        organisationMembershipCopiesRemoved: before.tenancyReferences.length,
        teamMembershipCopiesRemoved: before.teamReferences.length,
        directMessagesNormalized: before.directMessages.filter(row => row.needsNormalization).length,
        deepCrmApprovalLabelsCleared: approvalIds.length,
        callEventsNormalized: before.callEvents.filter(row => row.copiedFieldsPresent.length).length,
        missedCallLabelsNormalized: missedIds.length,
        boardIdentityLabelsCleared: boardIdentityLinkIds.length,
        commsAuthorLabelsCleared: commsAuthorIds.length,
        projectGrantsPreserved: after.preserve.projectGrants.length, channelGrantsPreserved: after.preserve.channelGrants.length } }
  }, { isolationLevel: 'Serializable', timeout: 60_000 })
}

const main = async () => {
  const args = process.argv.slice(2)
  const allowed = args.every(value => value === '--all-uoa' || value === '--apply'
    || value.startsWith('--organization-id=') || value.startsWith('--reviewed-digest='))
  if (!allowed) throw new Error('UNKNOWN_CUTOVER_ARGUMENT')
  const scope = { all: args.includes('--all-uoa'),
    organizationIds: args.filter(value => value.startsWith('--organization-id=')).map(value => value.slice(18)) }
  const prisma = new PrismaClient()
  try {
    if (args.includes('--apply')) {
      const reviewed = args.find(value => value.startsWith('--reviewed-digest='))?.slice(18)
      console.log(JSON.stringify(await applyUoaAuthorityCutover(prisma, scope, reviewed), null, 2))
    } else {
      const report = await prisma.$transaction(async db => {
        await db.$executeRaw`SET TRANSACTION READ ONLY`
        return inventoryUoaAuthority(db, scope)
      }, { isolationLevel: 'RepeatableRead', timeout: 60_000 })
      console.log(JSON.stringify(report, null, 2))
      if (report.conflicts.length > 0) process.exitCode = 2
    }
  } finally { await prisma.$disconnect() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error instanceof Error ? error.message : 'UOA_CUTOVER_FAILED'); process.exitCode = 1 })
}
