import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const mode = process.argv.includes('--before') ? 'before' : 'after'
const output = resolve(homedir(), '.nessie', 'testing', 'form-validation-product-secondary', mode)
await mkdir(output, { recursive: true })
await assertFreshServersAvailable()
const admin = await startAdmin()
const browser = await launchBrowser()
const failures = []
const headerAction = async (page, name) => {
  const action = page.getByRole('button', { name, exact: true })
  const overflow = page.getByRole('button', { name: 'More page actions', exact: true })
  await action.or(overflow).first().waitFor()
  if (await action.isVisible()) await action.click()
  else {
    await overflow.click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
}
try {
  for (const viewport of [{ width: 1280, height: 1000 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport })
    page.setDefaultTimeout(15_000)
    page.on('pageerror', (error) => failures.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') failures.push(message.text()) })
    console.log(`Capturing ${mode} at ${viewport.width}px`)
    await page.goto(`${ADMIN_URL}/e2e/task-sets/index.html?scenario=create`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.getByLabel(/^Name/).waitFor()
    const taskSetWrites = () => page.evaluate(() => window.taskSetFixture.calls.filter(
      (call) => call.method === 'POST' && call.path === '/api/v1/tasks/task-sets',
    ).length)
    const taskSetWritesBefore = await taskSetWrites()
    await page.getByRole('button', { name: 'Create batch job', exact: true }).click()
    if (mode === 'after') {
      assert.equal(await page.getByLabel(/^Name/).getAttribute('aria-invalid'), 'true')
      assert.equal(await taskSetWrites(), taskSetWritesBefore)
    }
    await page.getByLabel(/^Name/).scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(output, `task-set-empty-create-${viewport.width}.png`), fullPage: true })
    await page.getByLabel(/^Name/).fill('Validation screenshot batch job')
    await page.getByLabel(/^Objective/).fill('Show field-level validation.')
    await page.getByLabel('Shared instructions', { exact: true }).fill('Keep the example local to this fixture.')
    await page.getByLabel(/Processor model/).selectOption('local')
    await page.getByRole('button', { name: 'Create batch job', exact: true }).click()
    await page.getByRole('heading', { name: 'Validation screenshot batch job', exact: true }).waitFor()
    await headerAction(page, 'Add item')
    const dialog = page.getByRole('dialog', { name: 'Add item' })
    await dialog.waitFor()
    const beforeCalls = await page.evaluate(() => window.taskSetFixture.calls.filter(
      (call) => call.method === 'POST' && call.path.endsWith('/items'),
    ).length)
    await dialog.getByRole('button', { name: 'Add item', exact: true }).click()
    if (mode === 'after') {
      await dialog.getByLabel('Item instructions').waitFor()
      assert.equal(await dialog.getByLabel('Item instructions').getAttribute('aria-invalid'), 'true')
      assert.equal(await page.evaluate(() => window.taskSetFixture.calls.filter(
        (call) => call.method === 'POST' && call.path.endsWith('/items'),
      ).length), beforeCalls)
    } else {
      await page.waitForFunction((initial) => window.taskSetFixture.calls.filter(
        (call) => call.method === 'POST' && call.path.endsWith('/items'),
      ).length > initial, beforeCalls)
    }
    await page.screenshot({ path: resolve(output, `task-set-empty-item-${viewport.width}.png`), fullPage: true })
    if (mode === 'after') {
      await dialog.getByLabel('Item instructions').fill('Research the company website.')
      assert.equal(await dialog.getByLabel('Item instructions').getAttribute('aria-invalid'), null)
      await dialog.getByRole('button', { name: 'Add item', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => window.taskSetFixture.calls.filter(
        (call) => call.method === 'POST' && call.path.endsWith('/items'),
      ).length), beforeCalls + 1)
    } else {
      await headerAction(page, 'Add item')
      const validDialog = page.getByRole('dialog', { name: 'Add item' })
      await validDialog.getByLabel('Item instructions').fill('Research the company website.')
      await validDialog.getByRole('button', { name: 'Add item', exact: true }).click()
      await validDialog.waitFor({ state: 'hidden' })
    }
    await page.screenshot({ path: resolve(output, `task-set-item-added-${viewport.width}.png`), fullPage: true })
    await page.close()
  }
  assert.deepEqual(failures, [], failures.join('\n'))
  console.log(`Task Set empty-item ${mode} screenshots: ${output}`)
} catch (error) {
  console.error(admin.output())
  console.error(error)
  throw error
} finally {
  await browser.close()
  await stopProcess(admin)
}
