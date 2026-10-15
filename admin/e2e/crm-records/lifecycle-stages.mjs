import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createCrmFixture } from './fixtures.mjs'
import { createCommsPage } from '../comms/browser-context.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.CRM_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-lifecycle', 'screenshots')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/customers')
  for (const provider of ['deepcrm', 'hubspot']) for (const width of [1280, 390]) {
    const fixture = createCrmFixture(provider)
    const fieldKey = provider === 'deepcrm' ? 'lifecycle_stage' : 'lifecyclestage'
    fixture.fields.contacts.push({ key: fieldKey, label: 'Lifecycle', description: '', type: 'select', multiple: false,
      required: false, readOnly: false, custom: false, archivable: false, hasDefault: false,
      options: [{ value: 'lead', label: 'Lead' }, { value: 'customer', label: 'Customer' }] })
    fixture.records.contacts.values[fieldKey] = 'lead'
    const originalRespond = fixture.respond.bind(fixture)
    fixture.respond = (route, request) => {
      if (new URL(request.url()).pathname === '/api/comms/overview/lifecycle') {
        const field = fixture.fields.contacts.find((item) => item.key === fieldKey)
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: {
          state: 'ready', teamId: fixture.ids.team, provider, total: 1,
          stages: field.options.map(({ value, ...option }) => ({ ...option, key: value, count: value === 'lead' ? 1 : 0 })),
        } }) })
      }
      return originalRespond(route, request)
    }
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      await page.goto(`${adminUrl}/comms/customers?view=all`, { waitUntil: 'domcontentloaded' })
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
      await editor.getByRole('button', { name: 'Lead', exact: true }).click()
      await editor.getByLabel('Stage name', { exact: true }).fill('Trial')
      await editor.getByRole('button', { name: 'Change icon for Trial', exact: true }).click()
      const icons = page.getByRole('dialog', { name: 'Choose an icon', exact: true })
      await icons.waitFor()
      await page.screenshot({ path: join(shots, `${provider}-${width}-icons.png`), fullPage: true })
      await icons.getByRole('button', { name: 'Star', exact: true }).click()
      await icons.waitFor({ state: 'hidden' })
      await editor.getByLabel('Colour for Trial', { exact: true }).fill('#123456')
      await editor.getByRole('button', { name: 'Remove Customer', exact: true }).click()
      await editor.getByRole('button', { name: 'Add stage', exact: true }).click()
      await editor.getByRole('button', { name: 'New stage', exact: true }).click()
      await editor.getByLabel('Stage name', { exact: true }).fill('Qualified')
      await editor.getByRole('button', { name: 'Save', exact: true }).click()
      await editor.waitFor({ state: 'hidden' })
      const saved = fixture.fields.contacts.find((item) => item.key === fieldKey)
      assert.equal(saved.options[0].value, 'lead', 'renaming changed the stage identity')
      assert.equal(saved.options[0].label, 'Trial')
      assert.equal(saved.options[0].icon, 'star')
      assert.equal(saved.options[0].color, '#123456')
      assert.equal(saved.options[1].label, 'Qualified')
      assert.equal(fixture.records.contacts.values[fieldKey], 'lead', 'editing stages mutated contact assignments')
      assert.equal(await select.inputValue(), 'lead', 'editing changed the selected filter')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await select.waitFor()
      assert.equal(await select.inputValue(), 'lead')
      assert.equal(await select.locator('option:checked').textContent(), 'Lifecycle stage: Trial')
      if (width === 1280) {
        const menu = page.getByRole('navigation', { name: 'Clients', exact: true })
        assert.equal(await menu.getByRole('button', { name: 'Lifecycle', exact: true }).count(), 1,
          'Only the Inbox folds its stages under Lifecycle; Contacts keeps them under Records')
        const records = menu.getByRole('button', { name: 'Expand records', exact: true })
        await records.waitFor()
        assert.equal(await records.getAttribute('aria-expanded'), 'false')
        await records.click()
        const stage = menu.locator('a[href^="/comms/customers"][href*="stage=lead"]')
        await stage.waitFor()
        assert.equal(await stage.locator('svg[data-icon="star"]').count(), 1)
        assert.equal(await stage.locator('.clients-lifecycle-icon').evaluate((node) => getComputedStyle(node).color), 'rgb(18, 52, 86)')
        await page.reload({ waitUntil: 'domcontentloaded' })
        await menu.getByRole('button', { name: 'Collapse records', exact: true }).waitFor()
      }
      await select.selectOption('__edit_lifecycle__')
      editor = page.getByRole('dialog', { name: 'Edit lifecycle stages', exact: true })
      await editor.getByRole('button', { name: 'Trial', exact: true }).click()
      await editor.getByLabel('Stage name', { exact: true }).fill('Discard me')
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
      assert.equal(saved.options[0].label, 'Trial', 'Cancel persisted the draft')
      await select.selectOption('__edit_lifecycle__')
      await editor.getByRole('button', { name: 'Remove Trial', exact: true }).click()
      await editor.getByRole('button', { name: 'Remove Qualified', exact: true }).click()
      await editor.getByRole('button', { name: 'Save', exact: true }).click()
      await editor.getByRole('alert').waitFor()
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
      await page.screenshot({ path: join(shots, `${provider}-${width}-saved.png`), fullPage: true })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'horizontal overflow')
      assert.deepEqual(errors, [])
      console.log(`${provider} ${width}px: stage selection, rename, icons, colour, add/remove, persistence and Cancel passed`)
    } finally { await context.close() }
  }
} finally {
  await browser.close()
  await admin.stop()
}
console.log(`Screenshots: ${shots}`)
