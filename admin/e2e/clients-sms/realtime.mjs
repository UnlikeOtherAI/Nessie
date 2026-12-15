import assert from 'node:assert/strict'
import { join } from 'node:path'
import { smsConversationId, smsEndpointId } from './comms.mjs'

/** A webhook's content-free event redraws the existing inbox before its polling interval. */
export const verifySmsRealtime = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true })
  // This synthetic fixture needs a bearer, as the hosted activity socket does.
  await page.addInitScript(() => localStorage.setItem('nessie.admin.token', 'sms-review-realtime'))
  await page.setViewportSize({ width: 1280, height: 900 })
  let socket, arrived = false
  let connected
  const connectionReady = new Promise((resolve) => { connected = resolve })
  await page.routeWebSocket('**/api/v1/messaging/activity*', (connection) => {
    socket = connection
    connected()
    connection.onMessage((raw) => {
      const frame = JSON.parse(String(raw))
      if (frame.type === 'set_subscriptions' || frame.type === 'subscribe') connection.send(JSON.stringify({
        type: 'subscribed', scopes: frame.scopes, snapshot: { agents: [] },
      }))
    })
  })
  const list = '**/api/v1/comms/conversations?**'
  await page.route(list, async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    if (arrived) {
      const conversation = body.data.conversations.find((row) => row.id === smsConversationId)
      if (conversation) conversation.latestMessage = { kind: 'inbound', preview: 'Ahoj',
        occurredAt: new Date().toISOString(), attachment: null }
    }
    await route.fulfill({ response, json: body })
  })
  await page.goto(origin + '/comms/inbox?view=all&endpoint=' + smsEndpointId)
  const row = page.locator('a.comms-queue-row[href^="/comms/conversations/' + smsConversationId + '"]')
  await row.waitFor()
  await Promise.race([connectionReady, new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Activity socket did not connect')), 5000))])
  assert.ok(socket, 'The existing activity socket is connected')
  assert.equal(await row.getByText('Ahoj', { exact: true }).count(), 0)
  arrived = true
  socket.send(JSON.stringify({ type: 'event', event: 'comms.updated', data: {
    endpointId: smsEndpointId, conversationId: smsConversationId,
  }, ts: new Date().toISOString() }))
  await row.getByText('Ahoj', { exact: true }).waitFor({ timeout: 2000 })
  await page.screenshot({ path: join(artifacts, 'sms-webhook-realtime.png'), fullPage: true })
  await page.unroute(list)
}
