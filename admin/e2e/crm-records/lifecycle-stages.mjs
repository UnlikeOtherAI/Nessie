import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createCrmFixture } from './fixtures.mjs'
import { strictClientsFixture, observeClientsPage, assertClientsProof } from '../comms/clients-proof.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { verifyPeopleStages } from '../comms/people-stages.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

/** Waits for the fixture to hold what an autosave should have sent. */
const until = async (check, message) => {
  for (const started = Date.now(); Date.now() - started < 10_000;) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.fail(message)
}
const closed = (page) => page.locator('[role="dialog"]').filter({ hasText: 'Edit lifecycle stages' })
  .waitFor({ state: 'detached' })
const settled = (editor) => editor.evaluate(async (node) => {
  const animations = node.parentElement.getAnimations({ subtree: true })
  await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)))
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
})

const shots = process.env.CRM_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-lifecycle', 'screenshots')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/customers')
  for (const width of [1280, 390]) await verifyPeopleStages(browser, adminUrl, width)
  for (const provider of ['deepcrm', 'hubspot']) for (const width of [1280, 390]) {
    const proof = strictClientsFixture(createCrmFixture(provider))
    const { fixture } = proof
    const fieldKey = provider === 'deepcrm' ? 'lifecycle_stage' : 'lifecyclestage'
    fixture.fields.contacts.push({ key: fieldKey, label: 'Lifecycle', description: '', type: 'select', multiple: false,
      required: false, readOnly: false, custom: false, archivable: false, hasDefault: false,
      options: [{ value: 'lead', label: 'Lead' }, { value: 'customer', label: 'Customer' }] })
    fixture.records.contacts.values[fieldKey] = 'lead'
    const originalRespond = fixture.respond.bind(fixture)
    fixture.respond = (route, request) => {
      if (new URL(request.url()).pathname === '/api/v1/comms/overview/stages') {
        const field = fixture.fields.contacts.find((item) => item.key === fieldKey)
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: {
          state: 'ready', teamId: fixture.ids.team, provider,
          stages: field.options.map(({ value, ...option }) => ({ ...option, key: value })),
        } }) })
      }
      return originalRespond(route, request)
    }
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    const errors = observeClientsPage(page)
    try {
      await page.goto(`${adminUrl}/comms/customers?view=people`, { waitUntil: 'domcontentloaded' })
      const select = page.getByRole('combobox', { name: 'Lifecycle stage', exact: true })
      await select.waitFor()
      await select.selectOption('lead')
      await page.waitForURL('**stage=lead**')
      await select.selectOption('__edit_lifecycle__')
      let editor = page.getByRole('dialog', { name: 'Edit lifecycle stages', exact: true })
      await editor.waitFor()
      const initialColour = await editor.locator('.clients-lifecycle-icon').first().evaluate((mark) => {
        const channels = getComputedStyle(mark).color.match(/\d+/g).slice(0, 3)
        return `#${channels.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}`
      })
      assert.equal(await editor.locator('input[type=color]').first().inputValue(), initialColour)
      // One row per stage: icon, name, colour swatch, remove — and no hex box or repeated name.
      const boxes = await Promise.all([
        editor.getByRole('button', { name: 'Change icon for Lead', exact: true }),
        editor.getByRole('button', { name: 'Lead', exact: true }),
        editor.getByLabel('Colour for Lead', { exact: true }),
        editor.getByRole('button', { name: 'Remove Lead', exact: true }),
      ].map((control) => control.boundingBox()))
      const middles = boxes.map((box) => box.y + box.height / 2)
      assert(middles.every((middle) => Math.abs(middle - middles[0]) < 2), 'A stage is not one row')
      assert(boxes.every((box, index) => index === 0 || box.x > boxes[index - 1].x),
        'The row is not icon, name, swatch, remove')
      assert.equal(await editor.locator('input:not([type=color])').count(), 0, 'A hex box is still drawn')
      assert.equal(await editor.getByText('Lead', { exact: true }).count(), 1, 'The stage name is repeated')
      await page.screenshot({ path: join(shots, `${provider}-${width}-editor.png`), fullPage: true })
      const stages = () => fixture.fields.contacts.find((item) => item.key === fieldKey).options
      assert.equal(await editor.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'Stages save as they change')
      assert.equal(await editor.getByRole('button', { name: 'Cancel', exact: true }).count(), 0)
      await editor.getByRole('button', { name: 'Lead', exact: true }).click()
      await editor.getByLabel('Stage name', { exact: true }).fill('Trial')
      await editor.getByLabel('Stage name', { exact: true }).press('Enter')
      await until(() => stages()[0].label === 'Trial', 'A rename did not save on Enter')
      await editor.getByRole('button', { name: 'Change icon for Trial', exact: true }).click()
      const icons = page.getByRole('dialog', { name: 'Choose an icon', exact: true })
      await icons.waitFor()
      await page.screenshot({ path: join(shots, `${provider}-${width}-icons.png`), fullPage: true })
      await icons.getByRole('button', { name: 'Star', exact: true }).click()
      await icons.waitFor({ state: 'hidden' })
      await until(() => stages()[0].icon === 'star', 'An icon pick did not save')
      await editor.getByLabel('Colour for Trial', { exact: true }).fill('#123456')
      await until(() => stages()[0].color === '#123456', 'A colour pick did not save')
      await editor.getByRole('button', { name: 'Remove Customer', exact: true }).click()
      await until(() => stages().length === 1, 'Remove did not save')
      await editor.getByRole('button', { name: 'Add stage', exact: true }).click()
      await until(() => stages().length === 2, 'Add stage did not save')
      await editor.getByRole('button', { name: 'New stage', exact: true }).click()
      await editor.getByLabel('Stage name', { exact: true }).fill('Qualified')
      await until(() => stages()[1].label === 'Qualified', 'A rename did not save once typing rested')
      await editor.getByRole('status').filter({ hasText: /Saving…|Saved/ }).waitFor()
      await page.screenshot({ path: join(shots, `${provider}-${width}-autosaved.png`), fullPage: true })
      await editor.getByRole('button', { name: 'Close', exact: true }).click()
      await closed(page)
      assert.equal(stages()[0].value, 'lead', 'renaming changed the stage identity')
      assert.deepEqual(stages().map(({ label, icon, color }) => ({ label, icon, color: color ?? null })).slice(0, 1),
        [{ label: 'Trial', icon: 'star', color: '#123456' }])
      assert.equal(stages()[1].label, 'Qualified')
      assert.equal(fixture.records.contacts.values[fieldKey], 'lead', 'editing stages mutated contact assignments')
      assert.equal(await select.inputValue(), 'lead', 'editing changed the selected filter')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await select.waitFor()
      assert.equal(await select.inputValue(), 'lead')
      assert.equal(await select.locator('option:checked').textContent(), 'Lifecycle stage: Trial')
      if (width === 1280) {
        const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
        assert.equal(await menu.getByRole('button', { name: 'Lifecycle', exact: true }).count(), 1,
          'Only the Inbox folds its stages under Lifecycle; Contacts keeps them under People')
        const records = menu.getByRole('button', { name: 'Show lifecycle stages', exact: true })
        await records.waitFor()
        assert.equal(await records.getAttribute('aria-expanded'), 'false')
        await records.click()
        const stage = menu.locator('a[href^="/comms/customers"][href*="stage=lead"]')
        await stage.waitFor()
        assert.equal(await stage.locator('svg[data-icon="star"]').count(), 1)
        assert.equal(await stage.locator('.clients-lifecycle-icon').evaluate((node) => getComputedStyle(node).color), 'rgb(18, 52, 86)')
        await page.reload({ waitUntil: 'domcontentloaded' })
        await menu.getByRole('button', { name: 'Hide lifecycle stages', exact: true }).waitFor()
      }
      await select.selectOption('__edit_lifecycle__')
      editor = page.getByRole('dialog', { name: 'Edit lifecycle stages', exact: true })
      await editor.getByRole('button', { name: 'Remove Trial', exact: true }).click()
      await until(() => stages().length === 1, 'Removing one of two stages did not save')
      await editor.getByRole('button', { name: 'Remove Qualified', exact: true }).click()
      await editor.getByRole('alert').getByText('Keep at least one stage', { exact: false }).waitFor()
      await page.waitForTimeout(1_000)
      assert.deepEqual(stages().map((stage) => stage.label), ['Qualified'],
        'A list with no stage was sent instead of held')
      await page.screenshot({ path: join(shots, `${provider}-${width}-held.png`), fullPage: true })
      await editor.getByRole('button', { name: 'Close', exact: true }).click()
      await closed(page)
      await select.selectOption('__edit_lifecycle__')
      await editor.getByRole('button', { name: 'Qualified', exact: true }).waitFor()
      assert.equal(await editor.getByRole('button', { name: /^Remove / }).count(), 1, 'The held removal was kept')
      await settled(editor)
      await page.screenshot({ path: join(shots, `${provider}-${width}-saved.png`), fullPage: true })
      await editor.getByRole('button', { name: 'Close', exact: true }).click()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'horizontal overflow')
      assertClientsProof(proof, errors)
      console.log(`${provider} ${width}px: stage selection, rename, icons, colour, add/remove, autosave, a held invalid list and persistence passed`)
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await admin.stop()
}
console.log(`Screenshots: ${shots}`)
