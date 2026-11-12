import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { personDmKey, legacySelfDmKey, groupDmKey, sharedAgentDmKey } from '../../packages/schemas/dist/index.js'
import { inventoryUoaAuthority, applyUoaAuthorityCutover } from '../../scripts/uoa-authority-cutover.mjs'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('reviewed UOA cutover is redacted, scope bound, idempotent and preserves product grants', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: 'Private org' } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: `${randomUUID()}@example.test`,
    displayName: 'Private person' } })
  try {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
      externalTeamId: randomUUID(), name: 'Private team' } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'admin' } })
    const grant = await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'admin' } })
    const boardIdentity = await prisma.boardSourceIdentityLink.create({ data: {
      organizationId: organization.id, provider: 'linear', externalTenantKey: 'provider-tenant',
      externalUserId: 'provider-stable-user', userId: user.id, externalDisplayName: 'Private person',
      matchedBy: 'manual', createdByUserId: user.id,
    } })
    const agent = await prisma.agent.create({ data: { name: 'Product agent', organizationId: organization.id,
      teamId: team.id, ownerUserId: user.id, visibility: 'private' } })
    const conversation = await prisma.commsConversation.create({ data: { organizationId: organization.id, topic: 'Product discussion' } })
    const humanMessage = await prisma.commsMessage.create({ data: { conversationId: conversation.id, kind: 'note',
      body: 'Retain this product message', authorUserId: user.id, authorLabel: 'Private person', occurredAt: new Date() } })
    const agentMessage = await prisma.commsMessage.create({ data: { conversationId: conversation.id, kind: 'note',
      body: 'Agent note', authorAgentId: agent.id, authorLabel: 'Product agent', occurredAt: new Date() } })
    const providerMessage = await prisma.commsMessage.create({ data: { conversationId: conversation.id, kind: 'inbound',
      body: 'Provider message', authorLabel: 'Customer label', occurredAt: new Date() } })
    const approval = await prisma.approvalRequest.create({ data: { organizationId: organization.id,
      teamId: team.id, agentId: agent.id, requesterId: agent.id, action: 'deepcrm.tool.continue', reason: 'Decide',
      continuationToken: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
      context: { deepCrm: { requesterUserId: user.id, teamId: team.id,
        requesterName: 'Private person', teamName: 'Private team', productDecision: 'preserve' } } } })
    const direct = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
      projectId: project.id, type: 'dm', label: 'Private person',
      dmKey: personDmKey({ organizationId: organization.id, teamId: team.id, userIds: [user.id, user.id] }),
      members: { create: { userId: user.id } } } })
    const group = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
      projectId: project.id, type: 'dm', label: 'Private people',
      dmKey: groupDmKey({ organizationId: organization.id, teamId: team.id, userIds: [user.id], agentIds: [] }),
      members: { create: { userId: user.id } } } })
    const legacySelf = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
      projectId: project.id, type: 'dm', label: 'Private person',
      dmKey: legacySelfDmKey({ organizationId: organization.id, teamId: team.id, userId: user.id }),
      members: { create: { userId: user.id } } } })
    const productAgent = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
      projectId: project.id, type: 'dm', label: 'Product bot',
      dmKey: sharedAgentDmKey({ organizationId: organization.id, teamId: team.id, userId: user.id, agentId: randomUUID() }),
      members: { create: { userId: user.id } } } })
    const thread = await prisma.thread.create({ data: { channelId: direct.id } })
    const missed = await prisma.message.create({ data: { threadId: thread.id, role: 'assistant',
      content: 'Missed call from Private person', metadata: { kind: 'call_missed' } } })
    const callId = randomUUID()
    const incoming = await prisma.realtimeEvent.create({ data: { organizationId: organization.id,
      channelId: direct.id, eventType: 'call.incoming', payload: { type: 'event', event: 'call.incoming',
        ts: '2026-10-18T00:00:00.000Z', data: { callId, channelId: direct.id, revision: 1,
          caller: { id: user.id, displayName: 'Private person', avatarUrl: 'https://private.test/avatar' },
          channelName: 'Private people', meetingUri: 'https://private.test/meeting', expiresAt: 'old-ring-time' } } } })
    const originalProofId = randomUUID()
    const reference = { actor: { actorType: 'user', actorId: user.id },
      tenant: { organizationId: organization.id, teamId: team.id },
      actionContext: { requestId: 'captured-authority', uoaIdentity: {
        subject: user.uoaSub, organizationId: organization.externalOrgId, teamId: team.externalTeamId,
        tokenVersion: 7, assuranceCredentialId: originalProofId } } }
    // Inventory never admits this reference; there is deliberately no live proof credential.
    const disclosure = await prisma.disclosureGrant.create({ data: { organizationId: organization.id,
      messageId: missed.id, audienceKind: 'channel', audienceId: direct.id,
      grantedByUserId: user.id, grantActorContext: reference } })
    const dashboardReference = structuredClone(reference)
    const source = await prisma.dashboardDataSource.create({ data: { organizationId: organization.id,
      teamId: team.id, name: 'Product metrics', kind: 'http', origin: 'https://metrics.example.test',
      authorityUserId: user.id, outputColumns: [], createdByType: 'user', createdBy: user.id } })
    const dashboardEpoch = await prisma.dashboardSourceAuthorityEpoch.create({ data: {
      organizationId: organization.id, teamId: team.id, userId: user.id, sourceId: source.id,
      authorizerOrigin: dashboardReference, configurationDigest: 'isolated-inventory-only' } })
    await prisma.dashboardDataSource.update({ where: { id: source.id },
      data: { currentAuthorityEpochId: dashboardEpoch.id } })
    const publication = { teamName: 'Private published footer', language: 'en-GB', links: [], pictures: {},
      logoUrl: null, postalAddress: 'Published sender address' }
    const campaign = await prisma.newsletterCampaign.create({ data: { organizationId: organization.id,
      teamId: team.id, name: 'Product campaign', fromName: 'Product sender', content: {},
      status: 'sent', sendContext: publication } })
    const newsletterReference = structuredClone(reference)
    const newsletterEpoch = await prisma.newsletterSendAuthorityEpoch.create({ data: {
      campaignId: campaign.id, organizationId: organization.id, teamId: team.id, userId: user.id,
      actorContext: newsletterReference, kind: 'historical', contentRevision: 0 } })
    await prisma.newsletterCampaign.update({ where: { id: campaign.id },
      data: { currentSendAuthorityId: newsletterEpoch.id } })
    const researchReference = structuredClone(reference)
    const research = await prisma.productIntegrationRun.create({ data: {
      organizationId: organization.id, teamId: team.id, productSlug: 'deep-water',
      requestedByUserId: user.id, authorityActorContext: researchReference,
    } })
    const actionPayload = { organizationId: organization.id, runId: research.id,
      sourceActor: structuredClone(reference), privateFixtureText: 'Private queued question' }
    const action = await prisma.queueJob.create({ data: {
      topic: 'deep_water.brief.action', status: 'completed', payload: actionPayload,
    } })
    const unrelatedAction = await prisma.queueJob.create({ data: {
      topic: 'unrelated.fixture', status: 'completed', payload: actionPayload,
    } })
    const crmMetadata = { privateFixtureText: 'Private sync details', sync: { identity: {
      userId: user.id, authorizerOrigin: structuredClone(reference),
    } } }
    const crm = await prisma.productTeamEnablement.create({ data: {
      organizationId: organization.id, teamId: team.id, productSlug: 'deep-crm', metadata: crmMetadata,
    } })
    const nonCrm = await prisma.productTeamEnablement.create({ data: {
      organizationId: organization.id, teamId: team.id, productSlug: 'deep-water', metadata: crmMetadata,
    } })
    const archivedAt = new Date()
    await prisma.project.update({ where: { id: project.id }, data: { archivedAt } })
    await assert.rejects(prisma.message.update({ where: { id: missed.id }, data: { content: 'Ordinary edit' } }),
      /PROJECT_ARCHIVED/)
    const scope = { organizationIds: [organization.id] }
    let report = await inventoryUoaAuthority(prisma, scope)
    assert.equal(JSON.stringify(report).includes(originalProofId), false)
    const saved = report.savedAuthorities.find(row => row.id === disclosure.id)
    assert.equal(saved.kind, 'message_disclosure')
    assert.equal(saved.originalReferencePresent, true)
    assert.match(saved.referenceDigest, /^[a-f0-9]{64}$/)
    assert.equal(report.savedAuthorities.find(row => row.id === dashboardEpoch.id).kind, 'dashboard_epoch')
    const frozenPublication = report.savedAuthorities.find(row => row.id === campaign.id
      && row.kind === 'newsletter_publication')
    assert.equal(frozenPublication.originalReferencePresent, true)
    assert.match(frozenPublication.referenceDigest, /^[a-f0-9]{64}$/)
    assert.equal(JSON.stringify(report).includes(publication.teamName), false)
    assert.equal(report.savedAuthorities.find(row => row.id === newsletterEpoch.id).kind, 'newsletter_epoch')
    assert.equal(report.savedAuthorities.find(row => row.id === research.id).kind, 'deepwater_run')
    assert.equal(report.savedAuthorities.find(row => row.id === action.id).kind, 'deepwater_action_job')
    assert.equal(report.savedAuthorities.some(row => row.id === unrelatedAction.id), false)
    assert.equal(JSON.stringify(report).includes(actionPayload.privateFixtureText), false)
    const syncReference = report.savedAuthorities.find(row => row.id === crm.id)
    assert.equal(syncReference.kind, 'deepcrm_sync')
    assert.equal(syncReference.originalReferencePresent, true)
    assert.match(syncReference.referenceDigest, /^[a-f0-9]{64}$/)
    assert.equal(report.savedAuthorities.some(row => row.id === nonCrm.id), false)
    assert.equal(JSON.stringify(report).includes(crmMetadata.privateFixtureText), false)
    const syncReview = report.digest
    crmMetadata.sync.identity.authorizerOrigin.actionContext.uoaIdentity.assuranceCredentialId = randomUUID()
    await prisma.productTeamEnablement.update({ where: { id: crm.id }, data: { metadata: crmMetadata } })
    report = await inventoryUoaAuthority(prisma, scope)
    assert.notEqual(report.savedAuthorities.find(row => row.id === crm.id).referenceDigest, syncReference.referenceDigest)
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, syncReview, { readerVersion: 1 }), /INVENTORY_CHANGED/)
    const actionDigest = report.savedAuthorities.find(row => row.id === action.id).referenceDigest
    const originalReview = report.digest
    actionPayload.sourceActor.actionContext.uoaIdentity.assuranceCredentialId = randomUUID()
    await prisma.queueJob.update({ where: { id: action.id }, data: { payload: actionPayload } })
    report = await inventoryUoaAuthority(prisma, scope)
    assert.notEqual(report.savedAuthorities.find(row => row.id === action.id).referenceDigest, actionDigest)
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, originalReview, { readerVersion: 1 }), /INVENTORY_CHANGED/)
    const previousDigest = report.digest
    reference.actionContext.uoaIdentity.assuranceCredentialId = randomUUID()
    await prisma.disclosureGrant.update({ where: { id: disclosure.id }, data: { grantActorContext: reference } })
    report = await inventoryUoaAuthority(prisma, scope)
    assert.notEqual(report.digest, previousDigest, 'changed originals invalidate review even while presence stays true')
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, previousDigest, { readerVersion: 1 }), /INVENTORY_CHANGED/)
    assert.deepEqual(report.conflicts, [])
    for (const name of ['Private org', 'Private person', 'Private team', 'Private people', 'Product bot']) {
      assert.equal(JSON.stringify(report).includes(name), false)
    }
    assert.equal(JSON.stringify(report).includes(user.email), false)
    assert.deepEqual(report.commsAuthorLabels.map(row => ({ id: row.id, hasCopiedLabel: row.hasCopiedLabel })),
      [{ id: humanMessage.id, hasCopiedLabel: true }])
    const beforeAuthorEdit = report.digest
    await prisma.commsMessage.update({ where: { id: humanMessage.id }, data: { authorLabel: 'New private person' } })
    report = await inventoryUoaAuthority(prisma, scope)
    assert.notEqual(report.digest, beforeAuthorEdit)
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, beforeAuthorEdit), /INVENTORY_CHANGED/)
    assert.equal(report.teamReferences[0].hasRole, true)
    assert.deepEqual(report.boardIdentityLinks, [{ id: boardIdentity.id, hasCopiedDisplayName: true }])
    assert.equal(report.directMessages.length, 3)
    assert.deepEqual(report.deepCrmApprovals[0].copiedFieldsPresent, ['requesterName', 'teamName'])
    assert.ok(report.directMessages.every(row => row.needsNormalization))
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, report.digest, { readerVersion: 0 }), /UOA_READERS_NOT_READY/)
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, '0'.repeat(64), { readerVersion: 1 }), /INVENTORY_CHANGED/)
    await assert.rejects(prisma.$executeRaw`SELECT normalize_uoa_copied_label('messages', ${missed.id}::uuid,
      ${'0'.repeat(64)}, 'Missed call', ${report.digest})`, /UOA_CLEANUP_ROW_CHANGED/)
    await assert.rejects(prisma.$transaction(async tx => {
      await tx.uoaArchiveCleanupReceipt.create({ data: { relationName: 'messages', rowId: missed.id,
        beforeDigest: report.missedCalls.find(row => row.id === missed.id).contentDigest,
        reviewedDigest: report.digest, normalizedValue: 'Missed call' } })
      await tx.message.update({ where: { id: missed.id }, data: { content: 'Missed call', metadata: { unrelated: true } } })
    }), /PROJECT_ARCHIVED/)
    const result = await applyUoaAuthorityCutover(prisma, scope, report.digest)
    assert.deepEqual((await prisma.productTeamEnablement.findUniqueOrThrow({ where: { id: crm.id } })).metadata, crmMetadata)
    assert.deepEqual((await prisma.productIntegrationRun.findUniqueOrThrow({
      where: { id: research.id } })).authorityActorContext, researchReference)
    assert.deepEqual((await prisma.queueJob.findUniqueOrThrow({ where: { id: action.id } })).payload, actionPayload)
    assert.deepEqual((await prisma.disclosureGrant.findUniqueOrThrow({
      where: { id: disclosure.id } })).grantActorContext, reference)
    assert.deepEqual((await prisma.dashboardSourceAuthorityEpoch.findUniqueOrThrow({
      where: { id: dashboardEpoch.id } })).authorizerOrigin, dashboardReference)
    assert.equal((await prisma.dashboardDataSource.findUniqueOrThrow({
      where: { id: source.id } })).currentAuthorityEpochId, dashboardEpoch.id)
    assert.deepEqual((await prisma.newsletterCampaign.findUniqueOrThrow({
      where: { id: campaign.id } })).sendContext, publication)
    assert.deepEqual((await prisma.newsletterSendAuthorityEpoch.findUniqueOrThrow({
      where: { id: newsletterEpoch.id } })).actorContext, newsletterReference)
    assert.equal((await prisma.newsletterCampaign.findUniqueOrThrow({
      where: { id: campaign.id } })).currentSendAuthorityId, newsletterEpoch.id)
    assert.equal(result.counts.callEventsNormalized, 1)
    assert.equal(result.counts.boardIdentityLabelsCleared, 1)
    assert.equal(result.counts.commsAuthorLabelsCleared, 1)
    const retainedHuman = await prisma.commsMessage.findUniqueOrThrow({ where: { id: humanMessage.id } })
    assert.equal(retainedHuman.authorLabel, null)
    assert.equal(retainedHuman.authorUserId, user.id)
    assert.equal(retainedHuman.body, 'Retain this product message')
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({ where: { id: agentMessage.id } })).authorLabel, 'Product agent')
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({ where: { id: providerMessage.id } })).authorLabel, 'Customer label')
    const retainedBoardIdentity = await prisma.boardSourceIdentityLink.findUniqueOrThrow({ where: { id: boardIdentity.id } })
    assert.equal(retainedBoardIdentity.externalDisplayName, null)
    assert.equal(retainedBoardIdentity.externalUserId, 'provider-stable-user')
    assert.equal(retainedBoardIdentity.externalTenantKey, 'provider-tenant')
    assert.equal(retainedBoardIdentity.userId, user.id)
    assert.equal(result.counts.missedCallLabelsNormalized, 1)
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: missed.id } })).content, 'Missed call')
    assert.deepEqual((await prisma.realtimeEvent.findUniqueOrThrow({ where: { id: incoming.id } })).payload,
      { type: 'event', event: 'call.incoming', ts: '2026-10-18T00:00:00.000Z',
        data: { callId, channelId: direct.id, revision: 1 } })
    assert.equal(result.counts.projectGrantsPreserved, 1)
    assert.equal(result.counts.directMessagesNormalized, 3)
    assert.equal(result.counts.deepCrmApprovalLabelsCleared, 1)
    assert.deepEqual((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).context,
      { deepCrm: { requesterUserId: user.id, teamId: team.id, requesterName: null, teamName: null,
        productDecision: 'preserve' } })
    assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: direct.id } })).label, 'Direct Message')
    assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: group.id } })).label, 'Private chat')
    assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: legacySelf.id } })).label, 'Direct Message')
    assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: productAgent.id } })).label, 'Product bot')
    assert.equal(await prisma.channelMember.count({ where: { channelId: { in: [direct.id, group.id, legacySelf.id, productAgent.id] },
      userId: user.id } }), 4)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).displayName, null)
    assert.equal((await prisma.projectMember.findUniqueOrThrow({ where: { id: grant.id } })).role, 'admin')
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })).ownerUserId, user.id)
    const after = await inventoryUoaAuthority(prisma, scope)
    assert.deepEqual(after.teamReferences, [])
    assert.deepEqual(after.tenancyReferences, [])
    assert.equal(result.counts.organisationMembershipCopiesRemoved, 1)
    assert.equal(result.counts.teamMembershipCopiesRemoved, 1)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
    assert.deepEqual(after.principals[0].ownedFieldsPresent, [])
    const repeated = await applyUoaAuthorityCutover(prisma, scope, after.digest, { readerVersion: 1 })
    assert.equal(repeated.beforeDigest, repeated.afterDigest)
    assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: project.id } })).archivedAt.getTime(),
      archivedAt.getTime(), 'cleanup leaves archive state untouched')
    await assert.rejects(prisma.message.update({ where: { id: missed.id }, data: { content: 'Ordinary edit' } }),
      /PROJECT_ARCHIVED/)
    await assert.rejects(prisma.channel.update({ where: { id: direct.id }, data: { label: 'Ordinary rename' } }),
      /PROJECT_ARCHIVED/)
    const receipts = await prisma.uoaArchiveCleanupReceipt.findMany({ where: {
      rowId: { in: [missed.id, direct.id, group.id, legacySelf.id] } } })
    assert.equal(receipts.length, 4)
    assert.ok(receipts.every(row => row.consumed))
    assert.equal(receipts.find(row => row.rowId === missed.id).reviewedDigest, report.digest)
    await prisma.project.update({ where: { id: project.id }, data: { archivedAt: null } })
    const unknown = await prisma.channel.create({ data: { organizationId: organization.id, teamId: team.id,
      projectId: project.id, type: 'dm', label: 'Private person', members: { create: { userId: user.id } } } })
    const unclassified = await inventoryUoaAuthority(prisma, scope)
    assert.ok(unclassified.conflicts.some(row => row.code === 'HUMAN_DM_KEY_UNCLASSIFIED' && row.id === unknown.id))
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, unclassified.digest, { readerVersion: 1 }),
      /INVENTORY_CONFLICTS/)
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: 'not-a-real-credential' } })
    const conflict = await inventoryUoaAuthority(prisma, scope)
    assert.ok(conflict.conflicts.some(row => row.code === 'LOCAL_CREDENTIAL_ON_UOA_PRINCIPAL'))
    await assert.rejects(applyUoaAuthorityCutover(prisma, scope, conflict.digest, { readerVersion: 1 }), /INVENTORY_CONFLICTS/)
  } finally {
    await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { archivedAt: null } })
    const channels = await prisma.channel.findMany({ where: { organizationId: organization.id }, select: { id: true } })
    const messages = await prisma.message.findMany({ where: { thread: { channel: { organizationId: organization.id } } },
      select: { id: true } })
    await prisma.uoaArchiveCleanupReceipt.deleteMany({ where: { rowId: { in: [...channels, ...messages].map(row => row.id) } } })
    await prisma.queueJob.deleteMany({ where: {
      payload: { path: ['organizationId'], equals: organization.id },
      topic: { in: ['deep_water.brief.action', 'unrelated.fixture'] },
    } })
    await prisma.dashboardDataSource.updateMany({ where: { organizationId: organization.id },
      data: { currentAuthorityEpochId: null } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
