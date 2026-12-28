import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createCommsPage } from '../comms/page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createRelationshipsFixture } from './relationships-fixture.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'

const before = process.env.CRM_RELATIONSHIPS_BEFORE === '1'
const captureOnly = process.env.CRM_RELATIONSHIPS_CAPTURE_ONLY === '1'
const shots = process.env.CRM_RELATIONSHIPS_SHOTS_DIR
  || join(homedir(), '.nessie/testing/crm-relationships')
const evidence = []
const section = async (page, name = 'Relationships') => {
  const tab = page.getByRole('tab', { name, exact: true })
  const menu = page.getByRole('button', { name: 'Record sections', exact: true })
  await tab.or(menu).waitFor()
  if (await tab.isVisible()) await tab.click()
  else { await menu.click(); await page.getByRole('option', { name, exact: true }).click() }
}
const walk = async (browser, width) => {
  const fixture = createRelationshipsFixture()
  const { page, context } = await createCommsPage(browser, fixture, width, 900)
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  const panel = page.getByRole('tabpanel').filter({ visible: true })
  const control = () => panel.getByLabel('Relationship', { exact: true })
  const shot = async state => {
    await settled(page)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${state}: page overflow`)
    await page.screenshot({ path: join(shots, `${before ? 'before' : 'after'}-${state}-${width}.png`), fullPage: true })
  }
  const choose = async value => {
    if (before) await control().selectOption(value)
    else {
      await control().click()
      await page.locator(`[data-relationship-value="${value}"]`).click()
    }
  }
  const picker = () => panel.getByRole('button', { name: before ? 'Choose a record' : 'Choose from Notes', exact: true })
  const typePicker = () => panel.getByRole('combobox', { name: before ? 'Record type'
    : 'This relationship can link to more than one kind of record. Choose the kind first.', exact: true })
  const link = () => panel.getByRole('button', { name: 'Link record', exact: true })
  try {
    await page.goto(`${adminUrl}/comms/businesses`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: /^Harbour Holdings/ }).filter({ visible: true }).first().click()
    await section(page)
    await control().waitFor()
    if (!before) await control().getByText('Notes → about → Harbour Holdings', { exact: true }).waitFor()
    await shot('default')
    await control().click()
    if (!before) {
      const menu = page.getByRole('listbox', { name: 'Relationship', exact: true })
      await menu.waitFor()
      const bounds = await menu.boundingBox()
      assert(bounds.width <= Math.min(672, width), 'Relationship popup exceeds its bounded field')
      assert(bounds.x >= 0 && bounds.x + bounds.width <= width, 'Relationship popup leaves the viewport')
    }
    await shot('open')
    await page.keyboard.press('Escape')
    await choose('note-about:to')
    await picker().click()
    await panel.getByRole('button', { name: 'Notes example', exact: true }).waitFor()
    if (!before) {
      assert.equal(await panel.getByRole('button', { name: /Foreign team record|Foreign authority record|Wrong record type/ }).count(), 0)
      assert.equal(await panel.getByRole('combobox', { name: 'Record type', exact: true }).count(), 0)
    }
    await shot('chooser')
    await panel.getByRole('button', { name: 'Notes example', exact: true }).click()
    await link().waitFor()
    if (!before) {
      assert.equal(await panel.getByRole('button', { name: 'Clear selection', exact: true }).count(), 0)
      await panel.getByRole('button', { name: 'Change', exact: true }).click()
      await panel.getByPlaceholder('Search Notes', { exact: true }).waitFor()
      assert.equal(await link().count(), 0, 'Changing the choice left the old Link action available')
      const writes = fixture.relationshipWrites.length
      const search = panel.getByPlaceholder('Search Notes', { exact: true })
      fixture.failSearchOnce('Notes')
      await search.fill('Notes')
      await panel.getByText('Could not search the CRM.').waitFor()
      assert.equal(await panel.getByText('No records found.').count(), 0)
      assert.equal(await panel.getByRole('button', { name: 'Notes example', exact: true }).count(), 0)
      await shot('search-failed')
      await panel.getByRole('button', { name: 'Retry', exact: true }).click()
      await panel.getByRole('button', { name: 'Notes example', exact: true }).waitFor()
      assert.equal(await search.inputValue(), 'Notes')
      assert.deepEqual(fixture.directoryReads.slice(-2).map(read => read.query), ['Notes', 'Notes'])
      assert.equal(fixture.relationshipWrites.length, writes)
      assert.equal(await link().count(), 0)
      await panel.getByRole('button', { name: 'Cancel', exact: true }).click()
      await link().waitFor()
      assert.equal(fixture.relationshipWrites.length, writes, 'Cancelling the record choice wrote a link')
    }
    await shot('preview')
    await link().click()
    await panel.getByRole('link', { name: /^Notes example/ }).waitFor()
    assert.equal(fixture.relationshipWrites.length, 1)
    assert.equal(fixture.writePaths[0], `/api/v1/comms/crm-profiles/deepcrm/${fixture.ids.team}`
      + `/objects/${fixture.objects.business}/records/second-business/relations`)
    assert.deepEqual(fixture.relationshipWrites[0], { authorityVersion: '1', schemaVersion: '1',
      relationId: 'note-about', direction: 'to', targetObjectId: 'demo-notes', targetRecordId: 'demo-notes-1',
      operation: 'link', confirmed: true })
    await shot('result')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await panel.getByRole('link', { name: /^Notes example/ }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('relationship'), 'note-about:to')
    assert.deepEqual(errors, [])
    if (captureOnly) {
      evidence.push({ width, writes: fixture.relationshipWrites,
        writePaths: fixture.writePaths, links: fixture.links, errors })
      return
    }
    fixture.setAdvanced(true)
    if (before) {
      await page.reload({ waitUntil: 'domcontentloaded' })
      for (const direction of ['from', 'to']) {
        await choose(`self:${direction}`)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await control().waitFor()
        await shot(`self-${direction}`)
      }
      await choose('polymorphic:from')
      await page.reload({ waitUntil: 'domcontentloaded' })
      await panel.getByRole('button', { name: 'Choose a record', exact: true }).click()
      await shot('any-type')
      await typePicker().selectOption('demo-activities')
      await panel.getByRole('button', { name: 'Activities example', exact: true }).click()
      await link().click()
      await panel.getByRole('link', { name: /^Activities example/ }).waitFor()
      await shot('any-type-result')
      await choose('missing-type:to'); await shot('unknown-type')
      fixture.setIdentical(true); await page.reload({ waitUntil: 'domcontentloaded' })
      await choose('note-about:to'); await shot('ambiguous')
      assert.deepEqual(errors, [])
      evidence.push({ width, before, writes: fixture.relationshipWrites,
        writePaths: fixture.writePaths, links: fixture.links, errors })
      return
    }
    fixture.setForeignRows(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await control().waitFor()
    await picker().click()
    await panel.getByRole('button', { name: 'Notes example', exact: true }).waitFor()
    assert.equal(await panel.getByRole('button', {
      name: /Foreign team record|Foreign authority record|Foreign provider record|Wrong record type/,
    }).count(), 0)
    assert.equal(fixture.directoryReads.at(-1).objectId, 'demo-notes')
    assert.equal(fixture.directoryReads.at(-1).teamId, fixture.ids.team)
    await page.keyboard.press('Escape')
    await page.waitForFunction(button => button === document.activeElement, await picker().elementHandle())
    // Keyboard select, then Escape must leave the selected relation and restore its trigger.
    await control().focus(); await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
    assert.equal(new URL(page.url()).searchParams.get('relationship'), 'task-for:to')
    await control().focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('End')
    await page.keyboard.press('Escape')
    assert(await control().evaluate(node => node === document.activeElement), 'Escape lost keyboard focus')
    assert.equal(new URL(page.url()).searchParams.get('relationship'), 'task-for:to')
    await choose('task-about:to')
    await panel.getByRole('button', { name: 'Choose from Tasks', exact: true }).click()
    await panel.getByRole('button', { name: 'Tasks example', exact: true }).click()
    await panel.getByText('This will link: Tasks example → about → Harbour Holdings', { exact: true }).waitFor()
    fixture.setMode('denied'); await link().click()
    await panel.getByRole('alert').waitFor()
    assert.equal(fixture.links.length, 1, 'Denied link changed records')
    fixture.setMode('confirmation'); await link().click()
    await panel.getByText('Link these demo records?', { exact: true }).waitFor()
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(fixture.links.length, 1, 'Cancel changed records')
    await link().click()
    await panel.getByRole('button', { name: 'Confirm', exact: true }).click()
    await panel.getByRole('link', { name: /^Tasks example/ }).waitFor()
    assert(fixture.links.some(entry => entry.relationId === 'task-about' && entry.direction === 'to'))
    fixture.setMode('done')
    for (const direction of ['from', 'to']) {
      await choose(`self:${direction}`)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await control().getByText(direction === 'from'
        ? 'Harbour Holdings (this record) → refers to → Businesses'
        : 'Businesses → refers to → Harbour Holdings (this record)', { exact: true }).waitFor()
      await shot(`self-${direction}`)
      await panel.getByRole('button', { name: 'Choose from Businesses', exact: true }).click()
      await panel.getByRole('button', { name: 'Harbour Bakery', exact: true }).click()
      await link().click()
      await panel.getByRole('link', { name: /^Harbour Bakery/ }).waitFor()
      assert.equal(fixture.relationshipWrites.at(-1).relationId, 'self')
      assert.equal(fixture.relationshipWrites.at(-1).direction, direction)
      assert.equal(fixture.relationshipWrites.at(-1).targetRecordId, 'other-business')
    }
    await choose('polymorphic:from')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await panel.getByRole('button', { name: 'Choose a record', exact: true }).click()
    await shot('any-type')
    await typePicker().selectOption('demo-activities')
    await panel.getByRole('button', { name: 'Activities example', exact: true }).click()
    await panel.getByText('Activities example (Activities)', { exact: true }).waitFor()
    await link().click()
    await panel.getByRole('link', { name: /^Activities example/ }).waitFor()
    await shot('any-type-result')
    assert(fixture.links.some(entry => entry.relationId === 'polymorphic' && entry.objectId === 'demo-activities'))
    await choose('missing-type:to')
    await panel.getByText(/Nessie doesn't know what kind of record/).waitFor()
    assert.equal(await panel.getByText('Saved in the CRM.', { exact: true }).count(), 0)
    await shot('unknown-type')
    assert.equal(await panel.getByRole('button', { name: /^Choose/ }).count(), 0)
    fixture.setIdentical(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await choose('note-about:to')
    await panel.getByText(/Your CRM has more than one relationship named/).waitFor()
    await shot('ambiguous')
    await choose('separate-identical-definition:to')
    await picker().click()
    await panel.getByRole('button', { name: 'Notes example', exact: true }).click()
    await link().click()
    await panel.getByRole('link', { name: /^Notes example/ }).waitFor()
    assert.equal(fixture.relationshipWrites.at(-1).relationId, 'separate-identical-definition')
    await panel.getByRole('button', { name: 'Unlink', exact: true }).click()
    await panel.getByText('No records linked by this relationship yet.', { exact: true }).waitFor()
    assert(fixture.links.some(entry => entry.relationId === 'note-about'), 'Unlink removed a different same-named definition')
    fixture.setPermitted(false)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await control().waitFor()
    await choose('note-about:to')
    assert.equal(await panel.getByRole('button', { name: /^Choose/ }).count(), 0, 'Denied association write offered a picker')
    assert.equal(await panel.getByRole('button', { name: 'Unlink', exact: true }).count(), 0)
    await page.goBack({ waitUntil: 'domcontentloaded' })
    assert.equal(new URL(page.url()).pathname, '/comms/businesses')
    await page.goForward({ waitUntil: 'domcontentloaded' })
    await control().waitFor()
    assert.equal(new URL(page.url()).searchParams.get('relationship'), 'note-about:to')
    assert.equal(new URL(page.url()).searchParams.get('section'), 'relationships')
    fixture.setForeignRows(false)
    await section(page, 'Details')
    await page.getByRole('link', { name: 'Open record directory', exact: true })
      .filter({ visible: true }).click()
    await page.getByRole('link', { name: /^Harbour Holdings/ }).filter({ visible: true }).first().waitFor()
    assert.equal(new URL(page.url()).pathname,
      `/comms/objects/deepcrm/${fixture.ids.team}/${fixture.objects.business}`)
    assert.deepEqual(errors, [])
    evidence.push({ width, writes: fixture.relationshipWrites, writePaths: fixture.writePaths,
      directoryReads: fixture.directoryReads, reads: fixture.reads, links: fixture.links, errors })
  } catch (error) {
    await shot('failure')
    console.error(JSON.stringify({ url: page.url(), errors, body: await page.locator('body').innerText() }))
    throw error
  } finally { await context.close() }
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/comms/businesses')
  for (const width of [1280, 390]) await walk(browser, width)
  await writeFile(join(shots, 'flow-evidence.json'), JSON.stringify(evidence, null, 2))
  console.log(`PASS relationships ${before ? 'base capture' : captureOnly ? 'early capture' : 'full journey'} at 1280 and 390`)
} finally { await browser.close(); await admin.stop() }
