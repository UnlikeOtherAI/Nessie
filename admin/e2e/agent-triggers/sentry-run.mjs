import assert from 'node:assert/strict'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { VIEWPORTS, openDialog, openPage, posted, assertNoSidewaysScroll } from './helpers.mjs'

const PROJECT = '60000000-0000-4000-8000-000000000011'
const BOARD = '60000000-0000-4000-8000-000000000012'
const EPIC = '60000000-0000-4000-8000-000000000103'
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_AGENT_TRIGGERS_E2E_FIXTURE: '1' } })
let browser
try {
  browser = await launchBrowser()
  for (const viewport of VIEWPORTS) {
    const { page, dialog, context, errors } = await openDialog(browser, viewport.options, 'sentry')
    await dialog.locator('#trigger-name').fill('Sentry issues')
    await dialog.getByRole('group', { name: 'Trigger type' }).locator('input[type="radio"][value="webhook"]').check()
    await dialog.locator('#webhook-source').selectOption('sentry')
    assert.equal(await dialog.locator('#sentry-webhook-mode').inputValue(), 'new_issues')
    await dialog.locator('#sentry-webhook-mode').selectOption('every_event')
    await dialog.getByText(/requires Sentry Business or Enterprise/).waitFor()
    await dialog.locator('#sentry-webhook-mode').selectOption('new_issues')
    await dialog.locator('#sentry-webhook-org').fill('unlikeotherai')
    await dialog.locator('#sentry-webhook-project').selectOption(PROJECT)
    await dialog.locator('#sentry-webhook-board option[value="' + BOARD + '"]').waitFor({ state: 'attached' })
    await dialog.locator('#sentry-webhook-board').selectOption(BOARD)
    await dialog.locator('#sentry-route-0').fill('nessie-server')
    await dialog.locator('#sentry-route-epic-0').click()
    await page.getByRole('option', { name: /Tidy the settings page/ }).click()
    await dialog.getByRole('button', { name: 'Add a Sentry project', exact: true }).click()
    await dialog.locator('#sentry-route-1').fill('nessie-admin')
    await dialog.locator('#sentry-route-epic-1').click()
    await page.getByRole('option', { name: /Tidy the settings page/ }).click()
    await dialog.getByRole('button', { name: 'Remove route', exact: true }).last().click()
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await dialog.getByText('Enter the Sentry client secret.', { exact: true }).waitFor()
    const secret = 'test-only-client-secret'
    await dialog.locator('#sentry-webhook-secret').fill(secret)
    assert.equal(await dialog.locator('#sentry-webhook-secret').getAttribute('type'), 'password')
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
    assert.ok(!storage.includes(secret), 'the secret is not stored in a draft')
    await assertNoSidewaysScroll(page, viewport.name + ' Sentry create')
    await dialog.getByRole('button', { name: 'Create trigger', exact: true }).click()
    await page.waitForFunction(() => window.__agentTriggersFixture.posted.length > 0)
    const create = (await posted(page)).find(entry => entry.path.endsWith('/triggers'))
    assert.equal(create.body.webhookSigningSecret, secret)
    assert.equal(create.body.config.sentry.mode, 'new_issues')
    assert.deepEqual(create.body.config.sentry.routes, [{ projectSlug: 'nessie-server', epicId: EPIC }])
    assert.deepEqual(errors, [])
    await context.close()

    const edited = await openPage(browser, viewport.options, 'sentry-edit')
    await edited.page.locator('#sentry-webhook-secret').waitFor()
    assert.ok(await edited.page.locator('#webhook-source').isDisabled())
    assert.equal(await edited.page.getByTestId('trigger-visibility').count(), 0)
    assert.equal(await edited.page.locator('#sentry-webhook-secret').inputValue(), '')
    assert.ok((await edited.page.locator('#sentry-webhook-endpoint').inputValue()).endsWith('/60000000-0000-4000-8000-000000000050/webhook'))
    await edited.page.locator('#sentry-webhook-secret').fill('replacement-client-secret')
    await edited.page.getByRole('button', { name: 'Save client secret', exact: true }).click()
    await edited.page.getByText('Client secret updated.', { exact: true }).waitFor()
    assert.equal(await edited.page.locator('#sentry-webhook-secret').inputValue(), '')
    assert.ok((await posted(edited.page)).some(entry => entry.body.webhookSigningSecret === 'replacement-client-secret'))
    await assertNoSidewaysScroll(edited.page, viewport.name + ' Sentry edit')
    assert.deepEqual(edited.errors, [])
    await edited.context.close()
    console.log(viewport.name + ': Sentry routing, mode, refusal, creation and secret rotation passed')
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
