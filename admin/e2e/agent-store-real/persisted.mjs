import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
import { submitMentionedRequest } from '../disclosure/fixture.mjs'
import { call, eventually, request } from './http.mjs'
import { RUN_ANSWER } from './model.mjs'
import { DOCUMENT, INSTRUCTIONS, PROCEDURE, RULES } from './seed.mjs'

export const verifyInstall = async (prisma, id, scope, ownerId, versionId, token, visibility = 'team') => {
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id } })
  assert.equal(agent.visibility, visibility, `hired ${visibility === 'private' ? 'just for its owner' : 'for the team'}`)
  assert.deepEqual(
    [agent.ownerUserId, agent.teamId, agent.organizationId, agent.modelTier, agent.model, agent.provider],
    [ownerId, scope.teamId, scope.organizationId, 'medium', null, null], 'the chosen level, never a named pair')
  assert.equal(agent.systemPrompt, null, 'the canonical documents own instructions')
  assert.equal(agent.speakingStyle, null, 'the canonical documents own working rules')
  const origin = await prisma.agentListingInstall.findUniqueOrThrow({ where: { agentId: id } })
  assert.equal(origin.versionId, versionId)
  const home = await prisma.knowledgeSpace.findFirstOrThrow({ where: { ownerAgentId: id } })
  const pages = await prisma.knowledgePage.findMany({ include: { coreDocumentFor: true, publishedVersion: {
    include: { basisScopes: true, disclosureSources: true },
  } }, where: { spaceId: home.id, deletedAt: null } })
  assert.equal(pages.filter((page) => page.coreDocumentFor !== null).length, 2)
  const coreTexts = []
  for (const page of pages.filter((row) => row.coreDocumentFor !== null)) {
    const version = page.publishedVersion
    assert.ok(version?.attachmentId, 'core instructions are stored as real Markdown artifacts')
    assert.deepEqual([version.origin, version.trust, version.authorType, version.authorId],
      ['import', 'unverified_import', 'user', ownerId])
    assert.equal(version.basisScopes.length, 0)
    assert.equal(version.disclosureSources.length, 0)
    // A version's bytes are read through that exact version's download, which rechecks its disclosure.
    const response = await fetch(`${API_URL}/api/knowledge-base/pages/${page.id}/versions/${version.id}/download`,
      { headers: { authorization: `Bearer ${token}` } })
    assert.equal(response.status, 200)
    const text = await response.text()
    coreTexts.push(text)
  }
  assert.deepEqual(coreTexts.sort(), [INSTRUCTIONS, RULES].sort(),
    'downloaded canonical core bytes match both published instruction documents')
  const document = pages.find((page) => page.title === 'Handover method')
  assert.ok(document?.publishedVersion)
  assert.equal(document.publishedVersion.origin, 'import')
  assert.equal(document.publishedVersion.basisScopes.length, 0)
  assert.equal(document.publishedVersion.disclosureSources.length, 0)
  assert.ok(document.publishedVersion.attachmentId, 'the added document is a reachable artifact')
  const documentResponse = await fetch(`${API_URL}/api/knowledge-base/pages/${document.id}/versions/`
    + `${document.publishedVersion.id}/download`, { headers: { authorization: `Bearer ${token}` } })
  assert.equal(documentResponse.status, 200)
  assert.equal(await documentResponse.text(), `# Handover method\n\n${DOCUMENT}`)
  const schedules = await prisma.agentTrigger.findMany({ where: { agentId: id } })
  assert.equal(schedules.length, 1)
  assert.deepEqual([schedules[0].enabled, schedules[0].status], [false, 'paused'])
  const memories = await prisma.thought.findMany({ where: { ownerId: id, deletedAt: null } })
  assert.equal(memories.length, 1)
  assert.equal(memories[0].content, PROCEDURE)
  assert.deepEqual([memories[0].teamId, memories[0].organizationId, memories[0].privateToAgentId],
    [scope.teamId, scope.organizationId, id])
  assert.equal(memories[0].metadata.memory_origin, 'agent_store_install')
  // A team hire is in no room yet; a private hire lives in its own home, and its learning stays there.
  const bindings = await prisma.agentBinding.findMany({ include: { channel: true }, where: { agentId: id } })
  if (visibility === 'private') {
    assert.equal(bindings.length, 1)
    assert.deepEqual([bindings[0].channel.type, bindings[0].channel.visibility], ['dm', 'private'])
    assert.deepEqual([memories[0].audienceType, memories[0].audienceId], ['channel', bindings[0].channelId])
  } else {
    assert.equal(bindings.length, 0)
    assert.deepEqual([memories[0].audienceType, memories[0].audienceId], ['team', scope.teamId])
  }
  assert.equal(await prisma.run.count({ where: { agentId: id } }), 0)
  assert.equal(await prisma.toolGrant.count({ where: { agentId: id } }), 0)
  return memories[0].id
}

export const invisible = async (slug, token, itemId) => {
  for (const suffix of ['', '/items', `/items/${itemId}`, '/avatar', '/install-plan', '/install']) {
    const result = await request(`/api/agent-store/listings/${slug}${suffix}`, {
      ...(suffix === '/install' ? { body: { apps: [], include: { checklists: true,
        documents: true, learned: true, schedules: true }, modelTier: 'medium',
      modelSubscriptionId: null, name: 'Forbidden install', tools: [], visibility: 'team' },
      method: 'POST' } : {}), token,
    })
    assert.equal(result.status, 404, `${suffix}: ${JSON.stringify(result.body)}`)
  }
}

// The answer text alone is no recall evidence: the actual inference request
// must contain the seeded procedure and the durable run must finish.
export const runRecalls = async (prisma, model, scope, ownerToken, installer, agentId) => {
  const channel = await call('/api/channels', { body: { label: `Handover acceptance ${randomUUID().slice(0, 8)}`,
    projectId: scope.projectId, teamId: scope.teamId, visibility: 'public' }, method: 'POST', token: ownerToken })
  await call(`/api/agents/${agentId}/bindings`, { body: { channelId: channel.id },
    method: 'POST', token: ownerToken })
  const before = model.calls.length
  const startedAt = new Date()
  await installer.page.goto(`${ADMIN_URL}/channels/${channel.id}`, { waitUntil: 'domcontentloaded' })
  await installer.page.getByRole('button', { exact: true, name: 'Join' }).click()
  await submitMentionedRequest(installer.page, agentId, 'Installed', 'How should I hand work over?')
  const runId = await eventually(async () => {
    const run = await prisma.run.findFirst({ orderBy: { createdAt: 'desc' },
      where: { agentId, createdAt: { gte: startedAt }, threadId: channel.defaultThreadId } })
    assert.ok(run, 'the addressed agent started a durable run')
    assert.equal(run.status, 'completed', `run ${run.id}: ${run.status} ${run.errorMessage ?? ''}`)
    // The Medium level runs on the deployment's model, `store-source` (NESSIE_MODEL_NAME).
    const inference = model.calls.slice(before).filter((entry) => entry.body.model === 'store-source')
    assert.ok(inference.some((entry) => JSON.stringify([entry.body.messages, entry.body.input, entry.body.instructions])
      .includes(PROCEDURE)),
      'the real worker inference request recalls the seeded procedure')
    return run.id
  }, 120_000)
  await installer.page.getByTestId('reply-summary').click()
  await installer.page.getByText(RUN_ANSWER,
    { exact: true }).waitFor()
  await installer.snap(`recalled-${runId}`)
  return runId
}
