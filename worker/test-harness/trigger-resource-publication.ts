import assert from 'node:assert/strict'
import { canGrantDisclosure, resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { filterReadableAgentMessages } from '../../api/src/services/agent-read-disclosure.js'
import { loadRunToolCalls } from '../../api/src/services/agent-read-model.js'
import { resolveWriteRelease } from '../src/run/execute/requester-authority.js'
import { blocksExactSpaceEgress } from '../src/run/execute/private-conversation-write-gate.js'
import { teamAudienceBeyondTeamReadable } from '../src/run/execute/team-audience.js'
import type { setupTriggerResources } from '../test/db/trigger-resource-fixture.js'

type Fixture = Awaited<ReturnType<typeof setupTriggerResources>>

export async function privateSpacePublicationProbe(s: Fixture) {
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

  return async (runId: string, threadId: string, state: 'allow' | 'deny' | 'revoke-after-read') => {
    const messages = await prisma.message.findMany({
      where: { threadId, role: 'assistant' },
      include: { basisScopes: true, disclosureSources: true, thread: { select: { channelId: true } } },
    })
    const read = async (visibility: ReturnType<typeof reader>) => ({
      replies: await filterReadableAgentMessages(prisma, messages, visibility),
      previews: await loadRunToolCalls(prisma, scope.agentId, runId, { visibility }),
    })
    const containsMarker = (rows: typeof messages) => rows.some(message => message.content?.includes(s.restrictedText))
    if (state !== 'allow') {
      assert.equal(containsMarker(messages), false)
      const memberRead = await read(eligible)
      if (state === 'revoke-after-read') {
        assert.deepEqual(memberRead.previews, [])
        assert.equal(await visibleAt(eligible), false)
      }
      return { messages, memberRead }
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
    await prisma.knowledgeSpaceMember.delete({ where: {
      spaceId_userId: { spaceId: s.privateSpaceId, userId: scope.userId },
    } })
    const revoked = await read(eligible)
    assert.equal(containsMarker(revoked.replies), false)
    assert.deepEqual(revoked.previews, [])
    assert.equal(await visibleAt(eligible), false)
    return { memberRead, outsiderRead, siblingRead, originalScope, siblingScope, teamOutput, widerGrant,
      writeRelease, revoked }
  }
}
