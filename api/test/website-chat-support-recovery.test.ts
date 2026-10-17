import assert from 'node:assert/strict'
import test from 'node:test'
import { readCanonicalAgentCore } from '@nessie/knowledge'
import { SUPPORT_PROMPT } from '@nessie/team-admin'
import { createChat, send, websiteChatApp, withWebsiteChatFixture } from './website-chat-admin-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Support retries interrupted document provisioning on the same retained agent before enabling replies', async () =>
  withWebsiteChatFixture(async fixture => {
    let refuseStore = true
    const fileService = { ...fixture.fileService,
      store: async (...args: Parameters<typeof fixture.fileService.store>) => {
        if (refuseStore) throw new Error('Fixture storage temporarily unavailable')
        return fixture.fileService.store(...args)
      },
    }
    const app = websiteChatApp({ ...fixture, fileService }, fixture.adminId)
    try {
      const endpointId = await createChat(app)
      const url = `/api/comms/website-chat/${endpointId}/support`
      const failed = await app.inject(send('POST', url))
      assert.equal(failed.statusCode, 500, failed.body)
      const widget = await fixture.prisma.commsWebsiteChatWidget.findUniqueOrThrow({ where: { endpointId } })
      const agentId = widget.supportAgentId
      assert.ok(agentId, 'the first transaction committed the product agent')
      assert.equal(await fixture.prisma.commsEndpointAgentAccess.count({ where: { endpointId } }), 0,
        'an agent without its instructions must not answer')
      refuseStore = false
      const retried = await app.inject(send('POST', url))
      assert.equal(retried.statusCode, 200, retried.body)
      assert.equal(retried.json().data.agentId, agentId, 'retry preserves the existing product reference')
      const core = await readCanonicalAgentCore(fixture.prisma, fixture.fileService, {
        agentId, organizationId: fixture.organizationId,
      })
      assert.equal(core?.systemPrompt, SUPPORT_PROMPT)
      assert.equal(await fixture.prisma.agent.count({ where: { organizationId: fixture.organizationId } }), 1)
      assert.equal((await fixture.prisma.commsEndpointAgentAccess.findUniqueOrThrow({
        where: { endpointId_agentId: { endpointId, agentId } },
      })).mode, 'auto')
    } finally {
      await app.close()
    }
  }))
