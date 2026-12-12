import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { openTriggerEvidenceArchive } from './trigger-evidence-archive.js'

test('a signed direct-agent webhook reads as the private rule owner and honors source withdrawal', async t => {
  const { sourceRevision, save } = openTriggerEvidenceArchive(t)
  const { startIsolatedWorkerFixture } = await import('../../api/test/fixtures/manual-trigger-worker-start.js')
  const starts: string[] = []
  const worker = await startIsolatedWorkerFixture(t, { onStreamStart: async runId => { starts.push(runId) } })
  const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.js')
  const { assertGlobalQueuesQuiet } = await import('../test/db/support.js')
  const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
  const { createSignedDirectAgentFixture } = await import('./signed-direct-agent-fixture.js')
  const { ACCESS_DENIED_MESSAGE } = await import('../src/run/pa-tools/knowledge-page-gate.js')
  const s = await setupTriggerResources(t)
  await assertGlobalQueuesQuiet(s.prisma)
  assert.equal(await s.prisma.organization.count(), 1)
  const api = await triggerResourceApi(t, s.scope, s.authorId)
  const signed = await createSignedDirectAgentFixture(t, s)
  const allowed = await signed.prepare()
  const denied = await signed.prepare()
  const pageId = s.restrictedPage.id
  assert.ok(s.restrictedPage.latestVersion?.id)
  const plan = save('plan.json', {
    sourceRevision,
    key: ['06.02', 'http-webhook-signed', 'private-owner', 'read-source-page', 'read', 'configured-destination'],
    publisher: { authenticatedAs: 'webhook-hmac', humanId: null },
    ruleOwner: signed.scope.userId, workerActor: signed.scope.agentId, team: signed.scope.teamId,
    sourceAuthor: s.authorId, resource: pageId, fixtureRevision: s.restrictedPage.latestVersion.id,
    allow: { ...allowed, grant: 'space-member', starts: 1 },
    deny: { ...denied, grant: 'space-member-revoked', starts: 1 },
  })
  for (const [arm, prepared] of [['allow', allowed], ['deny', denied]] as const) {
    const receipt = await prepared.deliver()
    if (arm === 'deny') {
      await s.prisma.knowledgeSpaceMember.delete({ where: { spaceId_userId: {
        spaceId: s.privateSpaceId, userId: s.scope.userId,
      } } })
    }
    const ordinary = await api.observeRead(pageId)
    const text = `Synthetic signed webhook read observation ${randomUUID()}`
    const result = await worker.execute(receipt.runId, text, 'completed', [], [
      [{ toolName: 'tool_catalog', arguments: { action: 'load', operationIds: ['kb_page_read'] } }],
      [{ toolName: 'kb_page_read', arguments: { pageId, versionId: s.restrictedPage.latestVersion.id } }],
    ])
    const admission = await s.prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: receipt.runId } })
    const observedStarts = starts.filter(runId => runId === receipt.runId)
    const toolOutputs = result.requests.flatMap(raw => {
      const request = JSON.parse(raw) as { messages?: Array<{ role: string; content?: string }> }
      return request.messages?.filter(message => message.role === 'tool').map(message => message.content ?? '') ?? []
    })
    save(`${arm}-ordinary.json`, { plan, ...ordinary })
    save(`${arm}-worker.json`, { plan, receipt, observedStarts, admission, toolOutputs, posted: result.posted.id })
    assert.equal(ordinary.status, arm === 'allow' ? 200 : 403)
    assert.equal(ordinary.body.includes(s.restrictedText), arm === 'allow')
    assert.equal(toolOutputs.some(content => content.includes(s.restrictedText)), arm === 'allow')
    if (arm === 'deny') assert.ok(toolOutputs.some(content => content.includes(ACCESS_DENIED_MESSAGE)))
    assert.equal(observedStarts.length, 1)
    assert.equal(admission.verified, true)
    assert.ok(admission.triggerDeliveryIds.includes(receipt.deliveryId))
  }
})
