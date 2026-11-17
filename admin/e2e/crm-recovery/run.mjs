import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { createRecoveryFixture } from './fixtures.mjs'

process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
const before = process.env.CRM_RECOVERY_BEFORE === '1'
const captureOnly = process.env.CRM_RECOVERY_CAPTURE_ONLY === '1'
const output = resolve(process.env.CRM_RECOVERY_SHOTS_DIR ?? resolve(homedir(), '.nessie/testing/crm-recovery'))
await mkdir(output, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
const evidence = []
let activePage
const headerAction = async (page, name) => {
  await waitForStackSettled(page)
  const direct = page.getByRole('button', { name, exact: true }).or(page.getByRole('link', { name, exact: true }))
  const more = page.getByRole('button', { name: 'More page actions', exact: true })
  await direct.or(more).first().waitFor()
  if (!await direct.isVisible()) {
    await more.click()
    const option = page.getByRole('menuitem', { name, exact: true })
    return option.click()
  }
  await direct.click()
}
try {
  await warmAdmin(browser, '/comms/customers')
  for (const width of [1280, 390]) {
    const fixture = createRecoveryFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    activePage = page
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const person = `${adminUrl}/comms/customers/deepcrm/${fixture.ids.team}/record-1`
    const directory = `${adminUrl}/comms/objects/deepcrm/${fixture.ids.team}/obj-person`
    const take = async state => {
      await waitForStackSettled(page)
      await settled(page)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.screenshot({ path: resolve(output, `${before ? 'before' : 'after'}-${width}-${state}.png`), fullPage: true })
      evidence.push({ width, state, url: page.url() })
    }
    await page.goto(`${adminUrl}/comms/customers?view=people`)
    await page.getByRole('link', { name: /Casey Morgan/ }).first().waitFor()
    await take('people')
    if (width === 390) {
      const more = page.getByRole('button', { name: 'More page actions', exact: true })
      if (!before || await more.isVisible()) {
        await more.click()
        await take('people-actions')
        await page.keyboard.press('Escape')
      }
    }
    await page.getByRole('link', { name: /Casey Morgan/ }).first().click()
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    await take('active-detail')
    if (!before) {
      await page.getByRole('link', { name: 'Open record', exact: true }).click()
      await page.getByRole('heading', { name: 'A useful introduction', exact: true }).waitFor()
    }
    await page.goto(`${person}?section=timeline`)
    await page.getByRole('heading', { name: 'A useful introduction', exact: true }).waitFor()
    await take('timeline')
    if (before) await page.goto(`${adminUrl}/comms/records/deepcrm/${fixture.ids.team}/obj-note/note-1`)
    else {
      await page.getByRole('link', { name: 'Open record', exact: true }).click()
    }
    await page.getByRole('heading', { name: 'A useful introduction', exact: true }).waitFor()
    await take('note-detail')
    await page.goto(`${adminUrl}/comms/businesses`)
    await page.getByRole('link', { name: /Harbour Workshop/ }).first().waitFor()
    await take('business-directory')
    await page.getByRole('link', { name: /Harbour Workshop/ }).first().click()
    await page.getByRole('heading', { name: 'Harbour Workshop', exact: true }).waitFor()
    await take('business-detail')
    if (!before && !captureOnly) {
      await page.goto(`${adminUrl}/comms/businesses`)
      await headerAction(page, 'Add business')
      await page.getByRole('dialog').getByLabel(/^Name/).fill('Recovery workshop')
      await page.getByRole('dialog').getByRole('button', { name: 'Create business', exact: true }).click()
      await page.getByRole('heading', { name: 'Recovery workshop', exact: true }).waitFor()
      await page.reload()
      await page.getByLabel(/^Name/).fill('Recovery workshop updated')
      await page.getByLabel(/^Name/).press('Tab')
      await page.getByRole('status').getByText('Saved', { exact: true }).waitFor()
      await page.reload()
      await page.getByRole('heading', { name: 'Recovery workshop updated', exact: true }).waitFor()
      assert.equal(fixture.lifecycleRecords['business-created'].values.name, 'Recovery workshop updated')
      await headerAction(page, 'Delete')
      await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
      await page.getByText('This record is deleted. Restore it to edit it or use its other actions.', { exact: true }).waitFor()
      await page.goto(`${adminUrl}/comms/businesses`)
      await page.getByRole('link', { name: /Harbour Workshop/ }).first().waitFor()
      assert.equal(await page.getByRole('link', { name: /Recovery workshop updated/ }).count(), 0)
      await page.getByRole('combobox', { name: 'Show records', exact: true }).selectOption('deleted')
      await page.getByRole('link', { name: /Recovery workshop updated/ }).first().click()
      await page.reload()
      await headerAction(page, 'Restore')
      await page.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).click()
      await page.getByLabel(/^Name/).waitFor()
      assert.equal(fixture.lifecycleRecords['business-created'].deletedAt, null)
      fixture.calls.splice(0)
    }
    await page.goto(directory)
    await page.getByRole('link', { name: /Casey Morgan/ }).first().waitFor()
    await take('directory')
    if (before || captureOnly) {
      assert.equal(fixture.calls.length, 0, 'comparison captures never dispatch a mutation')
      await context.close(); continue
    }
    await page.goto(person)
    await headerAction(page, 'Delete')
    await page.getByRole('dialog').waitFor()
    await take('delete-confirmation')
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(fixture.calls.length, 0, 'cancel never dispatches')
    for (const [mode] of [['deny', 'You'], ['stale', 'The CRM changed.'],
      ['restrict', 'Linked records prevent deletion.']]) {
      fixture.setMode(mode)
      await headerAction(page, 'Delete')
      await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
      await page.getByRole('alert').waitFor()
      assert.equal(fixture.lifecycleRecords['record-1'].deletedAt, null, `${mode} never reports deleted`)
      await take(mode)
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
    }
    fixture.setMode('confirm')
    await headerAction(page, 'Delete')
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByText('Confirm deleting this shared CRM record.', { exact: true }).waitFor()
    await take('native-confirmation')
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
    assert.equal(fixture.lifecycleRecords['record-1'].deletedAt, null, 'Close retains an unapplied confirmation')
    await take('pending-confirmation')
    await page.reload()
    await page.getByRole('button', { name: 'Review pending action', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await page.getByText('This record is deleted. Restore it to edit it or use its other actions.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('textbox').count(), 0, 'a deleted record has no editable fields')
    assert.equal(await page.getByText('recordId', { exact: true }).count(), 0,
      'native reference ids stay out of the field display')
    await page.getByRole('link', { name: 'Harbour Workshop', exact: true }).waitFor()
    await take('deleted-detail')
    await page.goto(`${adminUrl}/comms/customers?view=people`)
    await page.getByRole('heading', { name: 'People', exact: true }).waitFor()
    assert.equal(await page.getByRole('link', { name: /Casey Morgan/ }).count(), 0)
    await headerAction(page, 'Deleted')
    await page.getByRole('link', { name: /Casey Morgan/ }).first().waitFor()
    assert.equal(new URL(page.url()).searchParams.get('state'), 'deleted')
    await page.goto(`${directory}?state=active`)
    await page.getByText('No records found.', { exact: true }).waitFor()
    await page.getByRole('combobox', { name: 'Show records', exact: true }).selectOption('deleted')
    await page.getByRole('link', { name: /Casey Morgan/ }).first().waitFor()
    await page.reload()
    assert.equal(await page.getByRole('combobox', { name: 'Show records', exact: true }).inputValue(), 'deleted')
    await take('deleted-directory')
    await page.getByRole('link', { name: /Casey Morgan/ }).first().click()
    fixture.setMode('conflict')
    await headerAction(page, 'Restore')
    await take('restore-confirmation')
    await page.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).click()
    await page.getByText('The record or its links conflict with current CRM data. Resolve the conflict before restoring.', { exact: true }).waitFor()
    await take('restore-conflict')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
    fixture.setMode('normal')
    await headerAction(page, 'Restore')
    await page.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).click()
    await page.getByRole('tab', { name: 'Overview', exact: true }).or(page.getByRole('button', { name: 'Record sections', exact: true })).waitFor()
    assert.equal(fixture.lifecycleRecords['record-1'].deletedAt, null)
    fixture.setMode('unknown')
    await headerAction(page, 'Delete')
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('button', { name: 'Check record', exact: true }).waitFor()
    await take('unknown')
    const count = fixture.calls.length
    await page.reload()
    await page.getByRole('button', { name: 'Review pending action', exact: true }).click()
    await page.getByRole('button', { name: 'Check record', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.equal(fixture.calls.length, count, 'read reconciliation never resends a mutation')
    await page.goto(`${person}?section=timeline`)
    // Deleted person keeps its independent note. Open the note by its supported directory/detail doorway.
    assert.equal(fixture.lifecycleRecords['note-1'].deletedAt, null)
    await page.goto(`${adminUrl}/comms/objects/deepcrm/${fixture.ids.team}/obj-note`)
    await page.getByRole('link', { name: /A useful introduction/ }).first().click()
    fixture.setMode('normal')
    await headerAction(page, 'Delete')
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByText('This record is deleted. Restore it to edit it or use its other actions.', { exact: true }).waitFor()
    assert.ok(fixture.lifecycleRecords['note-1'].deletedAt)
    await take('deleted-note')
    await page.goto(`${adminUrl}/comms/objects/deepcrm/${fixture.ids.team}/obj-note?state=deleted`)
    await page.getByRole('link', { name: /A useful introduction/ }).first().click()
    await page.reload()
    await headerAction(page, 'Restore')
    await page.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).click()
    await page.getByLabel(/^title/).waitFor()
    assert.equal(fixture.lifecycleRecords['note-1'].deletedAt, null)
    assert.equal(await page.getByLabel(/^title/).inputValue(), 'A useful introduction')
    const mutations = fixture.calls.length
    await page.goto(person.replace(fixture.ids.team, '99999999-9999-4999-8999-999999999999'))
    await page.getByText('Customer record is unavailable.', { exact: true }).waitFor()
    assert.equal(fixture.calls.length, mutations, 'another team offers no lifecycle mutation')
    assert.deepEqual(errors, [])
    await context.close()
    for (const mode of ['approval', 'unknown-no-change']) {
      const pendingFixture = createRecoveryFixture()
      pendingFixture.setMode(mode)
      const fresh = await createCommsPage(browser, pendingFixture, width, 900)
      activePage = fresh.page
      await fresh.page.goto(person)
      await headerAction(fresh.page, 'Delete')
      await fresh.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
      await fresh.page.getByRole('button', { name: 'Check record', exact: true }).waitFor()
      await fresh.page.reload()
      await fresh.page.getByRole('button', { name: 'Review pending action', exact: true }).click()
      await fresh.page.getByRole('button', { name: 'Check record', exact: true }).click()
      await fresh.page.getByText(mode === 'approval'
        ? 'The record has not changed. This page still cannot resume the CRM approval.'
        : 'The requested change is not visible yet. Its outcome is still unknown. You can check again; do not start another action.',
        { exact: true }).waitFor()
      assert.equal(pendingFixture.calls.length, 1, `${mode} never replays an uncertain or approved mutation`)
      await fresh.page.screenshot({ path: resolve(output, `after-${width}-${mode}.png`), fullPage: true })
      evidence.push({ width, state: mode, url: fresh.page.url() })
      if (mode === 'unknown-no-change') {
        pendingFixture.setBinding('another-native-team')
        await fresh.page.getByRole('button', { name: 'Check record', exact: true }).click()
        await fresh.page.getByText('The record could not be checked. Check your access or connection and try again.',
          { exact: true }).waitFor()
        assert.equal(pendingFixture.calls.length, 1, 'a replacement native source cannot resolve the original outcome')
        await fresh.page.reload()
        await fresh.page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
        assert.equal(await fresh.page.getByRole('button', { name: 'Review pending action', exact: true }).count(), 0)
        assert.equal(pendingFixture.calls.length, 1, 'another native authority cannot reconcile the old action')
        pendingFixture.setBinding('fixture-native-team-binding')
        await fresh.page.reload()
        await fresh.page.getByRole('button', { name: 'Review pending action', exact: true }).waitFor()
      }
      await fresh.context.close()
    }
  }
  await writeFile(resolve(output, 'evidence.json'), JSON.stringify({ revision: process.env.CRM_RECOVERY_REVISION,
    before, evidence }, null, 2))
  console.log(JSON.stringify({ passed: true, states: evidence.length, before }))
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    console.error(await activePage.locator('body').innerText())
    await activePage.screenshot({ path: resolve(output, 'failure.png'), fullPage: true })
  }
  throw error
} finally { await browser.close(); await admin.stop() }
