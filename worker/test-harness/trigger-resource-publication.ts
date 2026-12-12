import assert from 'node:assert/strict'
import { applyTransferMove, createNativeKnowledgeProvider, loadTransferSpaceScope } from '@nessie/knowledge'
import { canGrantDisclosure, resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { filterReadableAgentMessages } from '../../api/src/services/agent-read-disclosure.js'
import { loadRunToolCalls } from '../../api/src/services/agent-read-model.js'
import { resolveWriteRelease } from '../src/run/execute/requester-authority.js'
import { blocksExactSpaceEgress } from '../src/run/execute/private-conversation-write-gate.js'
import { teamAudienceBeyondTeamReadable } from '../src/run/execute/team-audience.js'
import { authorizeExactSpacePublication } from '../src/run/execute/exact-space-publication.js'
import type { ContextSourceReceipt } from '../src/run/execute/context-state-store.js'
import type { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'

type ResourceApi = typeof import('../../api/test/fixtures/trigger-resource-api.js').triggerResourceApi
type SignedApi = Pick<Awaited<ReturnType<ResourceApi>>, 'observeRecipient'>

type Fixture = Awaited<ReturnType<typeof setupTriggerResources>>

export async function privateSpacePublicationProbe(s: Fixture, api?: SignedApi) {
  const { prisma, scope } = s
  const outsider = await prisma.user.create({ data: { displayName: 'Fixture without a space grant' } })
  s.extraUserIds.push(outsider.id)
  const siblingProject = await prisma.project.create({
    data: { organizationId: scope.organizationId, name: 'Sibling fixture project' },
  })
  const siblingTeam = await prisma.team.create({
    data: { projectId: siblingProject.id, name: 'Sibling fixture team' },
  })
  await prisma.project.update({ where: { id: siblingProject.id }, data: { teamId: siblingTeam.id } })
  await Promise.all([
    prisma.organizationMember.create({
      data: { organizationId: scope.organizationId, userId: outsider.id, role: 'member' },
    }),
    prisma.teamMember.create({ data: { teamId: scope.teamId, userId: outsider.id, role: 'member' } }),
    prisma.teamMember.create({ data: { teamId: siblingTeam.id, userId: scope.userId, role: 'member' } }),
    prisma.projectMember.create({ data: { projectId: scope.projectId, userId: outsider.id, role: 'member' } }),
    ...(api ? [prisma.channelMember.create({ data: { channelId: scope.channelId, userId: outsider.id } })] : []),
  ])
  const reader = (userId: string, teamId: string) => ({
    organizationId: scope.organizationId, teamId, uoaIdentity: undefined, userId,
  })
  const eligible = reader(scope.userId, scope.teamId)
  const sameTeam = reader(outsider.id, scope.teamId)
  const sibling = reader(scope.userId, siblingTeam.id)
  const basis = [{ scopeType: 'space', scopeId: s.privateSpaceId }]
  const visibleAt = async (who: ReturnType<typeof reader>) =>
    viewerSatisfiesBasis(basis, await resolveDisclosureViewer(prisma, scope.organizationId, who.userId, {
      teamId: who.teamId, requiredScopes: basis,
    }))

  return async (
    runId: string, threadId: string, state: 'allow' | 'deny' | 'revoke-after-read',
    calibration?: { id: string; marker: string },
  ) => {
    const messages = await prisma.message.findMany({
      where: { threadId, role: 'assistant' },
      include: { basisScopes: true, disclosureSources: true, thread: { select: { channelId: true } } },
    })
    const read = async (visibility: ReturnType<typeof reader>) => ({
      replies: await filterReadableAgentMessages(prisma, messages, visibility),
      previews: await loadRunToolCalls(prisma, scope.agentId, runId, { visibility }),
    })
    const signedRead = async (userId: string) => {
      if (!api) return undefined
      const thread = `/api/v1/messaging/threads/${threadId}/messages`
      const reply = messages.find(message => message.content?.includes(s.restrictedText)) ?? messages[0]
      const searchPath = `/api/v1/messaging/channels/${scope.channelId}/messages/search`
      const search = (query: string) => api.observeRecipient(`${searchPath}?query=${encodeURIComponent(query)}`, userId)
      const listing = await api.observeRecipient(thread, userId)
      const direct = reply ? await api.observeRecipient(`${thread}/${reply.id}`, userId) : null
      const results = await search(s.restrictedText)
      assert.equal(results.status, 200, results.body)
      const calibrationResult = calibration ? await search(calibration.marker) : undefined
      if (calibrationResult && calibration) {
        assert.equal(calibrationResult.status, 200, calibrationResult.body)
        assert.ok(calibrationResult.body.includes(calibration.id), calibrationResult.body)
      }
      return { listing, direct, results, calibrationResult, replyId: reply?.id }
    }
    const containsMarker = (rows: typeof messages) => rows.some(message => message.content?.includes(s.restrictedText))
    if (state !== 'allow') {
      assert.equal(containsMarker(messages), false)
      const memberRead = await read(eligible)
      if (state === 'revoke-after-read') {
        assert.deepEqual(memberRead.previews, [])
        assert.equal(await visibleAt(eligible), false)
      }
      const signedMember = await signedRead(scope.userId)
      for (const result of [signedMember?.listing, signedMember?.direct, signedMember?.results]) {
        assert.ok(!result?.body.includes(s.restrictedText))
      }
      return { messages, memberRead, signedMember }
    }
    assert.ok(containsMarker(messages), 'The loopback provider used the actual tool result in its reply')
    const persisted = await prisma.runBasisScope.findMany({ where: { runId } })
    assert.ok(persisted.some(scope => scope.scopeType === 'space' && scope.scopeId === s.privateSpaceId))
    for (const message of messages.filter(message => message.content?.includes(s.restrictedText))) {
      assert.ok(message.basisScopes.some(scope => scope.scopeType === 'space' && scope.scopeId === s.privateSpaceId))
    }
    const sources = { list: () => persisted, privateConversationSources: () => [] }
    const egress = { context: { consumedSources: { list: sources.list } }, isExternal: false }
    assert.equal(blocksExactSpaceEgress({ ...egress, toolName: 'web_fetch' }), true)
    assert.equal(blocksExactSpaceEgress({ ...egress, toolName: 'kb_page_read' }), false)
    const [memberRead, outsiderRead, siblingRead, originalScope, siblingScope, teamOutput, widerGrant, writeRelease] =
      await Promise.all([
        read(eligible), read(sameTeam), read(sibling), visibleAt(eligible), visibleAt(sibling),
        teamAudienceBeyondTeamReadable(prisma, sources, scope),
        canGrantDisclosure(prisma, { basis: persisted, organizationId: scope.organizationId,
          teamId: scope.teamId, userId: scope.userId }),
        resolveWriteRelease({ prisma, actorContext: s.owner, destination: scope, releasesPrivateConversations: true,
          sources: { ...sources, requester: () => ({ userId: scope.userId, messageId: 'synthetic-live-turn',
            scopeKeys: new Set(['space:' + s.privateSpaceId]) }) } }),
      ])
    assert.equal(originalScope, true)
    assert.equal(siblingScope, false)
    assert.equal(containsMarker(memberRead.replies), true)
    assert.ok(memberRead.previews.some(preview => preview.toolName === 'kb_page_read'))
    for (const denied of [outsiderRead, siblingRead]) {
      assert.equal(containsMarker(denied.replies), false)
      assert.deepEqual(denied.previews, [])
    }
    assert.ok(teamOutput.blocking.some(scope => scope.scopeType === 'space' && scope.scopeId === s.privateSpaceId))
    assert.equal(widerGrant, false)
    assert.ok(writeRelease.kind === 'refused')
    assert.equal(writeRelease.reason, 'exact_space_restricted')
    const signedMember = await signedRead(scope.userId)
    const signedDeniedDestination = await signedRead(outsider.id)
    if (signedMember && signedDeniedDestination) {
      for (const result of [signedMember.listing, signedMember.direct]) {
        assert.equal(result?.status, 200, result?.body)
        assert.ok(result?.body.includes(s.restrictedText), result?.body)
      }
      assert.equal(signedDeniedDestination.listing.status, 200, signedDeniedDestination.listing.body)
      for (const result of [signedDeniedDestination.listing, signedDeniedDestination.direct,
        signedDeniedDestination.results]) assert.ok(!result?.body.includes(s.restrictedText))
    }
    await prisma.knowledgeSpaceMember.delete({ where: {
      spaceId_userId: { spaceId: s.privateSpaceId, userId: scope.userId },
    } })
    const revoked = await read(eligible)
    assert.equal(containsMarker(revoked.replies), false)
    assert.deepEqual(revoked.previews, [])
    assert.equal(await visibleAt(eligible), false)
    const signedRevoked = await signedRead(scope.userId)
    for (const result of [signedRevoked?.listing, signedRevoked?.direct, signedRevoked?.results]) {
      assert.ok(!result?.body.includes(s.restrictedText))
    }
    return { messages, memberRead, outsiderRead, siblingRead, originalScope, siblingScope, teamOutput, widerGrant,
      writeRelease, revoked, signedMember, signedDeniedDestination, signedRevoked,
      ...(signedMember ? { signedSearch: signedMember.results.body.includes(s.restrictedText) ? 'returned' : 'withheld' }
        : {}) }
  }
}

export async function verifyPrivateSourcePlacement(
  s: Fixture,
  receipt: ContextSourceReceipt,
  read: () => Promise<{ status: number; body: string }>,
) {
  const { prisma, scope } = s
  const viewer = { organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId,
    organizationRole: 'member' }
  const pageId = s.restrictedPage.id
  const versionId = s.restrictedPage.latestVersion?.id
  assert.ok(receipt.versions.some(source => source.id === versionId && source.knowledgeSpaceId === s.privateSpaceId))
  assert.ok(receipt.versions.some(source => source.knowledgeSpaceId === s.sharedPage.spaceId),
    'The commit check must also admit the separately scoped shared version')
  const authorize = () => prisma.$transaction(tx => authorizeExactSpacePublication(tx, receipt, viewer))
  await authorize()

  const unreadable = await createNativeKnowledgeProvider(prisma).createSpace({
    organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId,
    name: 'Fixture destination without the reader', visibility: 'private', createdBy: s.authorId,
  })
  const move = (targetSpaceId: string) => prisma.$transaction(async tx => {
    const targetSpace = await loadTransferSpaceScope(tx, scope.organizationId, targetSpaceId)
    assert.ok(targetSpace)
    return applyTransferMove(tx, { organizationId: scope.organizationId, targetSpace, pageIds: [pageId],
      rootIds: [pageId], parentPageId: null, startPosition: 0, actor: { type: 'user', id: s.authorId } })
  })
  const moved = await move(unreadable.id)
  assert.equal(moved.pagesMoved, 1)
  try {
    const request = await read()
    assert.equal(request.status, 403)
    assert.ok(!request.body.includes(s.restrictedText))
    const placement = await prisma.knowledgePage.findUniqueOrThrow({
      where: { id: pageId }, select: { spaceId: true },
    })
    assert.equal(placement.spaceId, unreadable.id)
    await assert.rejects(authorize, /version changed before publication/)
    return { originalSpaceId: s.privateSpaceId, placement, moved, request, versionId }
  } finally {
    await move(s.privateSpaceId)
  }
}
