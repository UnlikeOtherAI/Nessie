import assert from 'node:assert/strict'
import { join } from 'node:path'
import { smsConversationId, smsEndpointId } from './comms.mjs'

const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'

/** Both account types expose composition with no existing conversation and retain their own drafts. */
export const verifyFirstMessages = async ({ page, origin, artifacts, control }) => {
  await control({ reset: true })
  await page.addInitScript(() => localStorage.setItem('nessie.admin.token', 'sms-review-first-message'))
  let interceptActivity = true
  await page.routeWebSocket((url) => interceptActivity && url.pathname === '/api/v1/messaging/activity', (connection) => {
    connection.onMessage((raw) => {
      const frame = JSON.parse(String(raw))
      if (frame.type === 'set_subscriptions' || frame.type === 'subscribe') connection.send(JSON.stringify({
        type: 'subscribed', scopes: frame.scopes, snapshot: { agents: [] },
      }))
      if (frame.type === 'ping') connection.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }))
    })
  })
  const list = '**/api/v1/comms/conversations?**'
  await page.route(list, async (route) => {
    const response = await route.fetch(), body = await response.json()
    body.data.conversations = []
    await route.fulfill({ response, json: body })
  })
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.goto(origin + '/comms/inbox?view=all&endpoint=' + smsEndpointId)
    const textAction = page.getByRole('button', { name: 'New text message', exact: true })
    await textAction.waitFor()
    assert.equal(await textAction.isEnabled(), true)
    await textAction.click()
    let dialog = page.getByRole('dialog', { name: 'Text a customer', exact: true })
    const textSend = dialog.getByRole('button', { name: 'Send', exact: true })
    if (expectInlineValidation) await textSend.click()
    else assert.equal(await textSend.isDisabled(), true, `${width}px: empty text send should remain disabled`)
    if (expectInlineValidation) {
      assert.equal(await dialog.getByLabel(/^Mobile number/).getAttribute('aria-invalid'), 'true',
        `${width}px: empty mobile number did not show an inline error`)
      await dialog.getByRole('alert').getByText('Required', { exact: true }).first().waitFor()
    }
    await page.screenshot({ path: join(artifacts, 'first-text-empty-validation-' + width + '.png'),
      fullPage: true, animations: 'disabled' })
    await dialog.getByLabel(/^Mobile number/).fill('+447700900322')
    await dialog.getByLabel(/^Message/).fill('Ahoj')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.reload()
    await textAction.click()
    dialog = page.getByRole('dialog', { name: 'Text a customer', exact: true })
    assert.equal(await dialog.getByLabel(/^Mobile number/).inputValue(), '+447700900322')
    assert.equal(await dialog.getByLabel(/^Message/).inputValue(), 'Ahoj')
    assert.ok(await dialog.getByText('+44 7700 900123', { exact: true }).isVisible())
    await page.screenshot({ path: join(artifacts, 'first-text-empty-account-' + width + '.png'),
      fullPage: true, animations: 'disabled' })
    const sending = page.waitForRequest((request) => request.method() === 'POST'
      && new URL(request.url()).pathname === '/api/v1/comms/sms/conversations')
    await dialog.getByRole('button', { name: 'Send', exact: true }).click()
    const text = (await sending).postDataJSON()
    assert.equal(text.endpointId, smsEndpointId)
    assert.equal(text.body, 'Ahoj')
    await page.waitForURL('**/comms/conversations/' + smsConversationId + '*')
    assert.equal(new URL(page.url()).searchParams.get('endpoint'), smsEndpointId)

    const endpoints = (await (await page.request.get(origin + '/api/v1/comms/endpoints')).json()).data.endpoints
    const account = endpoints.find((row) => row.provider === 'email' && row.canReply)
    assert.ok(account)
    await page.goto(origin + '/comms/inbox?view=all&endpoint=' + account.id)
    await page.getByRole('button', { name: 'New email', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Email a customer', exact: true })
    const emailSend = dialog.getByRole('button', { name: 'Send', exact: true })
    if (expectInlineValidation) await emailSend.click()
    else assert.equal(await emailSend.isDisabled(), true, `${width}px: empty email send should remain disabled`)
    if (expectInlineValidation) {
      assert.equal(await dialog.getByLabel(/^To/).getAttribute('aria-invalid'), 'true',
        `${width}px: empty email address did not show an inline error`)
      await dialog.getByRole('alert').getByText('Required', { exact: true }).first().waitFor()
    }
    await page.screenshot({ path: join(artifacts, 'first-email-empty-validation-' + width + '.png'),
      fullPage: true, animations: 'disabled' })
    await dialog.getByLabel(/^To/).fill('customer@example.test')
    await dialog.getByLabel(/^Subject/).fill('Nabídka')
    await dialog.getByLabel(/^Message/).fill('Ahoj, mám nabídku.')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.reload()
    await page.getByRole('button', { name: 'New email', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Email a customer', exact: true })
    assert.equal(await dialog.getByLabel(/^Subject/).inputValue(), 'Nabídka')
    // An email body is the rich email editor: its words, not a field value.
    assert.equal((await dialog.getByRole('textbox', { name: 'Message' }).innerText()).trim(), 'Ahoj, mám nabídku.')
    assert.ok(await dialog.getByText(account.address, { exact: true }).isVisible())
    assert.ok(await dialog.getByRole('button', { name: 'Attach files', exact: true }).isVisible())
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: join(artifacts, 'first-email-empty-account-' + width + '.png'),
      fullPage: true, animations: 'disabled' })
    const emailSent = page.waitForRequest((request) => request.method() === 'POST'
      && new URL(request.url()).pathname === '/api/v1/comms/email/conversations')
    await dialog.getByRole('button', { name: 'Send', exact: true }).click()
    const email = (await emailSent).postDataJSON()
    assert.equal(email.endpointId, account.id)
    assert.equal(email.to, 'customer@example.test')
    assert.equal(email.subject, 'Nabídka')
    assert.equal(email.body, 'Ahoj, mám nabídku.')
    await page.waitForURL('**/comms/conversations/*')
    assert.equal(new URL(page.url()).searchParams.get('endpoint'), account.id)
  }
  const startPath = '**/api/v1/comms/sms/conversations'
  let existingAttempts = 0
  await page.route(startPath, async (route) => {
    existingAttempts += 1
    await route.fulfill({ json: { ok: true, data: { conversationId: smsConversationId,
      existing: true, messageId: null, deliveryState: null } } })
  })
  await page.goto(origin + '/comms/inbox?view=all&endpoint=' + smsEndpointId)
  await page.getByRole('button', { name: 'New text message', exact: true }).click()
  const existingDialog = page.getByRole('dialog', { name: 'Text a customer', exact: true })
  await existingDialog.getByLabel(/^Mobile number/).fill('+447700900321')
  await existingDialog.getByLabel(/^Message/).fill('Keep this draft')
  await existingDialog.getByRole('button', { name: 'Send', exact: true }).click()
  await existingDialog.getByText(/Nothing was sent; your message is saved here/).waitFor()
  assert.equal(await existingDialog.getByRole('button', { name: 'Send', exact: true }).isEnabled(), false)
  await existingDialog.getByRole('link', { name: 'Open conversation', exact: true }).click()
  await page.waitForURL('**/comms/conversations/' + smsConversationId + '*')
  assert.equal(existingAttempts, 1)
  await page.goto(origin + '/comms/inbox?view=all&endpoint=' + smsEndpointId)
  await page.getByRole('button', { name: 'New text message', exact: true }).click()
  assert.equal(await page.getByRole('dialog').getByLabel(/^Message/).inputValue(), 'Keep this draft')
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.unroute(startPath)
  const numberPath = origin + '/api/v1/comms/sms-administration/numbers/fabd48a1-edf1-4c02-8d96-149f39809735/pause'
  const number = async () => (await (await page.request.get(origin + '/api/v1/comms/sms-administration/directory')).json()).data.numbers
    .find((row) => row.id === 'fabd48a1-edf1-4c02-8d96-149f39809735')
  const paused = await page.request.post(numberPath, { data: { revision: (await number()).revision, paused: true } })
  assert.equal(paused.status(), 200)
  await page.goto(origin + '/comms/inbox?view=all&endpoint=' + smsEndpointId)
  const unavailable = page.getByRole('button', { name: 'New text message', exact: true })
  await unavailable.waitFor()
  assert.equal(await unavailable.isEnabled(), false, 'Unavailable sending keeps a visible action with its explanation')
  assert.equal(await unavailable.getAttribute('title'), 'This account cannot send right now.')
  const resumed = await page.request.post(numberPath, { data: { revision: (await number()).revision, paused: false } })
  assert.equal(resumed.status(), 200)
  await page.unroute(list)
  interceptActivity = false
}
