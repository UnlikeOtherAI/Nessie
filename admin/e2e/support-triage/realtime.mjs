// NESSIE_TRIAGE_BROWSER_DB=1 node --import tsx admin/e2e/support-triage/run.mjs
// Use an isolated migrated Postgres fixture database, like the API DB suites.
import assert from 'node:assert/strict'
import { metaApp, metaRouteDeps, mutation, withMetaFixture } from '../../../api/test/comms-meta-fixture.ts'
import { supportFixture } from '../../../api/test/support-triage-fixture.ts'
import { actor } from '../../../api/test/comms-fixture.ts'
import { registerCustomerCommsEndpointRoutes } from '../../../api/src/routes/customer-comms-endpoints.ts'
import { listConversationTickets, withClientConversation }
  from '../../../api/src/services/comms/conversation-tickets.ts'

export const checkRevocation = (browser, url) => withMetaFixture(async f => {
  const { prisma, organizationId, teamId, facebookEndpointId: endpointId, outsiderId: userId, memberId } = f
  const s = await supportFixture(f)
  const { taskId } = await s.submit(s.first)
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, select: { id: true, status: true } })
  await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { grantRequired: true } })
  await prisma.commsEndpointGrant.create({ data: { userId, endpointId, role: 'responder', grantedByUserId: memberId } })
  const viewer = actor(organizationId, userId, teamId)
  const reader = await browser.newPage()
  const manager = await browser.newPage()
  const app = metaApp()
  try {
    const publish = message => reader.evaluate(frame => window.notify({ type: 'event', ...frame }), message)
    const deps = metaRouteDeps(f, memberId)
    deps.realtimeHub = { publishWs: async (_, message) => publish(message) }
    registerCustomerCommsEndpointRoutes(app, deps)
    await reader.exposeFunction('readTask', () => withClientConversation(prisma, viewer, task))
    await reader.exposeFunction('readTickets', async () => {
      try { return await listConversationTickets(prisma, viewer, s.first.conversationId) }
      catch (error) {
        if (error.code !== 'NOT_FOUND') throw error
        return { tickets: [], hidden: 0 }
      }
    })
    await reader.goto(url)
    const visible = async () => {
      await reader.locator('#inbox').getByText(s.first.title, { exact: false }).waitFor({ timeout: 10000 })
      await reader.locator('#sources').getByText(s.first.reason).waitFor({ timeout: 10000 })
    }
    const hidden = async () => {
      await reader.locator('#sources').getByText(/cannot open 1/).waitFor({ timeout: 10000 })
      await reader.waitForFunction(() => {
        const inbox = document.querySelector('#inbox')
        return inbox.dataset.fetching === '0' && !inbox.innerText
      }, null, { timeout: 10000 })
      assert.ok(!(await reader.locator('body').innerText()).includes(s.first.reason))
    }
    await visible()
    const where = { id: s.first.messageId }
    await prisma.commsMessage.update({ where, data: { providerDeletedAt: new Date() } })
    await publish({ event: 'comms.updated', data: {} })
    await hidden()
    await prisma.commsMessage.update({ where, data: { providerDeletedAt: null } })
    await publish({ event: 'comms.updated', data: {} })
    await visible()
    await manager.exposeFunction('revoke', async () => {
      const response = await app.inject(mutation('DELETE',
        '/api/v1/comms/endpoints/' + endpointId + '/grants/' + userId, { remove: true }))
      return response.statusCode
    })
    assert.equal(await manager.evaluate(() => window.revoke()), 200)
    await hidden()
    console.log('Two browser contexts passed withdrawal and grant removal without reloading')
  } finally {
    await reader.close()
    await manager.close()
    await app.close()
  }
})
