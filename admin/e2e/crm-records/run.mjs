import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { assertAdvertisedCoverage } from '../../../packages/site-agent-browser/e2e/capabilities/assert-advertised-coverage.mjs'
import { inspectWithTransientRetry } from '../site-agent-clients/inspect.mjs'
import { createCrmFixture } from './fixtures.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.CRM_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'clients-businesses-20260930')
const expectInlineValidation = process.env.FORM_VALIDATION_EXPECT_INLINE !== '0'
const contextFor = async (browser, fixture, width) => {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; close() {} send() {} }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  const page = await context.newPage(); const errors = []
  page.setDefaultTimeout(25_000); page.on('pageerror', (error) => errors.push(String(error)))
  return { context, page, errors }
}
// A record's tabs, as a strip on a wide screen or the sections menu on a phone.
const sectionNames = async (page) => {
  const menu = page.locator('button[aria-label="Record sections"][aria-haspopup="listbox"]')
  await page.getByRole('tab').first().or(menu).waitFor()
  if (!(await menu.isVisible())) return page.getByRole('tab').allInnerTexts()
  await menu.click()
  await assertCoverage(page, 'contact-section-picker')
  const names = await page.locator(`#${await menu.getAttribute('aria-controls')}`).getByRole('option').allInnerTexts()
  await page.keyboard.press('Escape')
  return names
}
const openSection = async (page, name) => {
  const menu = page.locator('button[aria-label="Record sections"][aria-haspopup="listbox"]')
  if (await menu.isVisible()) {
    await menu.click()
    await page.getByRole('listbox').getByRole('option', { name, exact: true }).click()
  } else await page.getByRole('tab', { name, exact: true }).click()
}
// The person page (clients-people-list.md §2): the CRM record with the person's
// emails and numbers, languages, conversations and history beside it.
const walkPerson = async (page, fixture, provider, width) => {
  await page.goto(`${adminUrl}/comms/customers?view=people`)
  await page.getByRole('heading', { name: 'People', exact: true }).waitFor()
  await assertCoverage(page, `${provider}-${width}-contacts-list`, { name: 'Add contacts', role: 'button' })
  await webClick(page, 'Add contacts')
  await page.getByRole('dialog', { name: 'Add contacts', exact: true }).waitFor()
  await assertCoverage(page, `${provider}-${width}-add-contact-dialog`, { name: 'Cancel', role: 'button' })
  await webClick(page, 'Cancel')
  await page.getByRole('dialog', { name: 'Add contacts', exact: true }).waitFor({ state: 'hidden' })
  const person = `${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`
  await page.goto(person)
  await page.getByTestId('person-reach').getByText('No conversations linked yet', { exact: true }).waitFor()
  await openSection(page, 'Details')
  await assertCoverage(page, `${provider}-${width}-contact-detail`, { name: 'Loyalty', operation: 'fill' })
  await page.getByText('No emails or numbers are linked to this person yet.', { exact: true }).waitFor()
  assert.deepEqual((await sectionNames(page)).map((name) => name.trim()), ['Overview', 'Timeline', 'Details', 'Follow-ups', 'Relationships'],
    'A person nobody has reached showed empty Conversations and History tabs')
  await page.screenshot({ path: join(shots, `${provider}-${width}-person-not-reached.png`), fullPage: true })
  fixture.setLinkedContacts(2)
  await page.reload()
  await page.getByTestId('person-reach').getByText(/^Reached through 1 channel · last active /).waitFor()
  assert.deepEqual((await sectionNames(page)).map((name) => name.trim()),
    ['Overview', 'Timeline', 'Details', 'Follow-ups', 'Conversations', 'Relationships', 'History'])
  const identities = page.getByRole('list', { name: 'Emails and numbers' })
  await identities.getByText('casey@acme.example', { exact: true }).waitFor()
  await identities.getByText('+447700900123', { exact: true }).waitFor()
  assert.equal(await identities.getByText('Linked to Casey Morgan').count(), 0, 'A row named the page it is on')
  await page.getByRole('heading', { name: 'Languages', exact: true }).waitFor()
  await page.getByText('Casey M. is linked to this person too, and may be the same contact.', { exact: true }).waitFor()
  await page.screenshot({ path: join(shots, `${provider}-${width}-person-linked.png`), fullPage: true })
  await page.getByRole('button', { name: 'Review', exact: true }).click()
  const review = page.getByRole('dialog', { name: 'Merge contacts', exact: true })
  await review.getByText('Casey M.', { exact: true }).first().waitFor()
  await assertCoverage(page, `${provider}-${width}-merge-review-dialog`)
  await page.screenshot({ path: join(shots, `${provider}-${width}-person-duplicate-review.png`), fullPage: true })
  await page.keyboard.press('Escape')
  await review.waitFor({ state: 'hidden' })
  await openSection(page, 'Conversations')
  await page.getByRole('tabpanel').getByText('Launch checklist').first().waitFor()
  await page.screenshot({ path: join(shots, `${provider}-${width}-person-conversations.png`), fullPage: true })
  await openSection(page, 'History')
  await page.getByRole('tabpanel').getByText('Linked to Casey Morgan', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('section'), 'history', 'The tab is not in the address')
  fixture.setLinkedContacts(1)
  await page.reload()
  await page.getByRole('tabpanel').getByText('Linked to Casey Morgan', { exact: true }).waitFor()
  assert.equal(await page.getByText(/may be the same contact/).count(), 0, 'One contact was named a duplicate')
  fixture.setLinkedContacts(0)
}
/** Waits until the fixture has taken another write, then for the form's line to say it landed. */
const saved = async (page, fixture, before) => {
  for (let tries = 0; fixture.calls.length <= before && tries < 100; tries += 1) await page.waitForTimeout(100)
  assert(fixture.calls.length > before, 'The change was never sent')
  await page.getByRole('status').getByText('Saved', { exact: true }).waitFor()
}
/** A screen sliding in stays inert until it lands; what is typed into it before then goes nowhere. */
const live = (page, locator) => locator.and(page.locator(':not([inert] *)'))
const ensureSiteAgentFixture = async (page) => {
  const installed = await page.evaluate(() => Boolean(window.__siteAgentClientsFixture)).catch(() => false)
  if (installed) return
  await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
  await page.waitForFunction(() => window.__siteAgentClientsFixture)
}
const inspect = async (page) => {
  await ensureSiteAgentFixture(page)
  return inspectWithTransientRetry(() => page.evaluate(() => window.__siteAgentClientsFixture.inspectWithInventory()))
}
const execute = async (page, name, args) => page.evaluate(({ name, args }) =>
  window.__siteAgentClientsFixture.tools.execute(name, args), { name, args })
const assertCoverage = async (page, label, expected) => {
  await ensureSiteAgentFixture(page)
  // Some routed pages paint a loading shell before their list or record form.
  // Wait for an actual enabled foreground control, and for the named control
  // when this step is about to use one; an empty observation is never a pass.
  try {
    await page.waitForFunction((target) => {
      const controls = window.__siteAgentClientsFixture.coverageInventory().supported
      return target
        ? controls.some((control) => (!target.role || control.role === target.role)
          && control.name === target.name && (!target.operation || control.operations.includes(target.operation)))
        : controls.length > 0
    }, expected ?? null, { timeout: 25_000 })
  } catch (error) {
    // A readiness timeout is distinct from a later coverage mismatch. Keep its
    // diagnostic bounded and limited to visible semantic roles and names.
    const inventory = await page.evaluate(() => window.__siteAgentClientsFixture.coverageInventory())
      .catch(() => ({ supported: [] }))
    const controls = inventory.supported.slice(0, 80).map(({ role, name }) => ({ role,
      name: String(name).slice(0, 120) }))
    console.error(`WebMCP readiness timeout: ${JSON.stringify({ label,
      expected: expected ? { role: expected.role, name: expected.name } : null,
      controls, omitted: Math.max(0, inventory.supported.length - controls.length) })}`)
    throw error
  }
  const { snapshot, inventory } = await inspect(page)
  let result
  try {
    result = await assertAdvertisedCoverage(page, snapshot, label, () => inventory)
  } catch (error) {
    // A bounded side-by-side diagnosis preserves the strict assertion while
    // making a role/name/operation mismatch distinguishable from a stale or
    // incomplete observation. Snapshot text and field values are omitted.
    const diagnostic = JSON.stringify({ label,
      status: snapshot.status, error: snapshot.error, truncated: snapshot.value?.truncated,
      observed: snapshot.value?.controls?.slice(0, 80).map(({ ref, role, name, operations }) => ({
        hasRef: Boolean(ref), role, name, operations,
      })),
      supported: inventory.supported.slice(0, 80), excluded: inventory.excluded })
    console.error(`WebMCP coverage diagnostic: ${diagnostic.slice(0, 12_000)}`)
    throw error
  }
  return { snapshot, result }
}
const webClick = async (page, name) => {
  const { snapshot } = await assertCoverage(page, `before click ${name}`, { role: 'button', name })
  const control = snapshot.value.controls.find((item) => item.role === 'button' && item.name === name)
  assert.ok(control, `No fresh WebMCP button ref for ${name}`)
  assert.equal((await execute(page, 'page_click', { ref: control.ref })).status, 'dispatched', name)
}
const webFill = async (page, name, value) => {
  const { snapshot } = await assertCoverage(page, `before fill ${name}`, { name, operation: 'fill' })
  const control = snapshot.value.controls.find((item) => item.name === name && item.operations?.includes('fill'))
  assert.ok(control, `No fresh WebMCP fill ref for ${name}`)
  assert.equal((await execute(page, 'page_fill', { fields: [{ ref: control.ref, value }] })).status, 'dispatched', name)
}
const more = async (page) => {
  const fold = page.getByText(/^More fields/)
  if (!(await fold.evaluate((summary) => summary.parentElement.open))) await fold.click()
}
const walk = async (browser, provider, width) => {
  const fixture = createCrmFixture(provider)
  const { context, page, errors } = await contextFor(browser, fixture, width)
  try {
    await page.goto(`${adminUrl}/comms/businesses`, { waitUntil: 'domcontentloaded' })
    await page.addScriptTag({ type: 'module', url: '/e2e/site-agent-clients/bridge.ts' })
    await page.waitForFunction(() => window.__siteAgentClientsFixture)
    await page.getByRole('heading', { name: 'Businesses', exact: true }).waitFor()
    await assertCoverage(page, `${provider}-${width}-business-list`, { role: 'button', name: 'Add business' })
    await page.getByRole('link', { name: /^Harbour Workshop/ }).click()
    await page.getByRole('heading', { name: 'Harbour Workshop', exact: true }).waitFor()
    await assertCoverage(page, `${provider}-${width}-business-detail`, { name: 'Turnover', operation: 'fill' })
    assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0, 'The record form kept a Save button')
    const turnover = live(page, page.getByLabel('Turnover', { exact: true }))
    let before = fixture.calls.length
    await webFill(page, 'Turnover', '125.5')
    await turnover.press('Enter')
    await saved(page, fixture, before)
    assert.equal(fixture.calls.at(-1).method, 'PATCH')
    assert.deepEqual(fixture.calls.at(-1).body.values, { turnover: 125.5 }, 'Changed-key patch included untouched fields')
    await page.screenshot({ path: join(shots, `${provider}-${width}-business-details.png`), fullPage: true })
    assert(await page.getByLabel('Private note').count() === 0, 'Redacted value became a writable control')
    // The first write moved the record and the CRM on; the next is judged against what was read again.
    before = fixture.calls.length
    await turnover.fill('130')
    await turnover.blur()
    await saved(page, fixture, before)
    assert.equal(fixture.records.businesses.values.turnover, 130, 'A second change was refused as stale')
    fixture.changeElsewhere('businesses', { name: 'Harbour Workshop Ltd' })
    await turnover.fill('140')
    await turnover.press('Enter')
    await page.getByRole('alert').getByText('Updated by someone else just now', { exact: true }).waitFor()
    assert.equal(fixture.records.businesses.values.turnover, 130, 'A write over somebody else’s change reached the CRM')
    await page.waitForFunction(() => [...document.querySelectorAll('input')].some((input) => input.value === 'Harbour Workshop Ltd'))
    assert.equal(await turnover.inputValue(), '130', 'A refused number stayed as typed instead of the CRM’s value')
    await page.screenshot({ path: join(shots, `${provider}-${width}-business-changed-elsewhere.png`), fullPage: true })
    before = fixture.calls.length
    await turnover.fill('140')
    await turnover.press('Enter')
    await saved(page, fixture, before)
    assert.equal(fixture.records.businesses.values.turnover, 140)
    if (provider === 'deepcrm') {
      fixture.setRecordChallenge(true)
      await turnover.fill('150')
      await turnover.press('Enter')
      await page.getByText('DeepCRM asks before this change is saved. Save it?', { exact: true }).waitFor()
      assert(await turnover.isDisabled(), 'The fields stayed editable while the CRM asked for confirmation')
      assert.equal(fixture.records.businesses.values.turnover, 140, 'The confirmation pretended to save')
      await page.screenshot({ path: join(shots, `${provider}-${width}-business-confirmation.png`), fullPage: true })
      await page.getByRole('button', { name: 'Cancel', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('input[type="number"]')?.value === '140')
      assert.equal(fixture.records.businesses.values.turnover, 140, 'A declined confirmation wrote the value')
      fixture.setRecordChallenge(true)
      before = fixture.calls.length
      await turnover.fill('150')
      await turnover.press('Enter')
      await page.getByRole('button', { name: 'Confirm', exact: true }).click()
      await saved(page, fixture, before + 1)
      assert.equal(fixture.records.businesses.values.turnover, 150)
    }
    await page.getByRole('link', { name: 'Fields', exact: true }).click()
    await page.getByRole('heading', { name: 'Fields', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add field', exact: true }).click()
    let dialog = page.getByRole('dialog', { name: 'Add field', exact: true })
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    const fieldName = dialog.getByLabel(/^Name\s*\*?$/)
    if (expectInlineValidation) {
      assert.equal(await fieldName.getAttribute('aria-invalid'), 'true', 'An empty field name had no inline error')
      await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
    }
    await page.screenshot({ path: join(shots, `${provider}-${width}-field-definition-validation.png`), fullPage: true })
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Opening notes')

    await dialog.getByLabel('Type', { exact: true }).selectOption('select')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    if (expectInlineValidation) await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
    await page.screenshot({ path: join(shots, `${provider}-${width}-field-options-required.png`), fullPage: true })
    if (provider === 'deepcrm') {
      await dialog.getByLabel('Type', { exact: true }).selectOption('reference')
      await dialog.getByRole('button', { name: 'Save', exact: true }).click()
      if (expectInlineValidation) await dialog.getByRole('alert').getByText('Required', { exact: true }).waitFor()
      await page.screenshot({ path: join(shots, `${provider}-${width}-field-reference-required.png`), fullPage: true })
    }
    await dialog.getByLabel('Type', { exact: true }).selectOption('text')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Opening notes')

    const noteType = provider === 'hubspot' ? 'textarea' : 'text'
    await dialog.getByLabel('Type', { exact: true }).selectOption(noteType)
    await page.screenshot({ path: join(shots, `${provider}-${width}-field-definition.png`), fullPage: true })
    if (process.env.CRM_FIELD_VALIDATION_ONLY === '1') {
      console.log(`PASS ${provider} at ${width}: empty field-definition validation states captured`)
      return
    }
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('list').getByText('Opening notes', { exact: true }).waitFor()
    assert.equal(fixture.fields.businesses.find((field) => field.key === 'opening_notes')?.type, noteType)
    const row = page.getByLabel('Fields', { exact: true }).getByRole('listitem').filter({ hasText: 'Opening notes' })
    await row.getByRole('button', { name: 'Edit', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Edit', exact: true })
    assert(await dialog.getByLabel('Field key').isDisabled(), 'Saved field key remained editable')
    assert(await dialog.getByLabel('Type').isDisabled(), 'Saved field type remained editable')
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Hours notes')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('list').getByText('Hours notes', { exact: true }).waitFor()
    await page.goto(`${adminUrl}/comms/businesses/${provider}/${fixture.ids.team}/record-1`)
    await more(page)
    const notes = page.getByLabel('Hours notes', { exact: true })
    fixture.setRefuse(true)
    await notes.fill('Weekdays 09:00–17:00')
    await notes.blur()
    await page.getByRole('alert').getByText(/^The change was not saved/).waitFor()
    assert.equal(fixture.records.businesses.values.opening_notes, undefined, 'Refused write reached CRM fixture')
    fixture.setRefuse(false)
    before = fixture.calls.length
    if (noteType === 'textarea') {
      // A long text keeps what was typed, and Retry sends it again.
      assert.equal(await notes.inputValue(), 'Weekdays 09:00–17:00', 'A refused long text lost what was typed')
      await page.screenshot({ path: join(shots, `${provider}-${width}-long-text-refused.png`), fullPage: true })
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
    } else {
      assert.equal(await notes.inputValue(), '', 'A refused short text kept a value the CRM does not hold')
      await notes.fill('Weekdays 09:00–17:00')
      await notes.press('Enter')
    }
    await saved(page, fixture, before)
    assert.equal(fixture.records.businesses.values.opening_notes, 'Weekdays 09:00–17:00')
    await page.getByRole('link', { name: 'Fields', exact: true }).click()
    await page.getByLabel('Fields', { exact: true }).getByRole('listitem').filter({ hasText: 'Hours notes' })
      .getByRole('button', { name: 'Archive', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Archive Hours notes?', exact: true })
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click()
    if (provider === 'deepcrm') {
      await dialog.getByText('This will hide 1 existing value. Proceed?', { exact: true }).waitFor()
      assert(fixture.fields.businesses.some((field) => field.key === 'opening_notes'), 'Challenge pretended to archive')
      await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    }
    await dialog.waitFor({ state: 'hidden' })
    assert(!fixture.fields.businesses.some((field) => field.key === 'opening_notes'))
    await page.goto(`${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    before = fixture.calls.length
    await webFill(page, 'Loyalty', '7')
    await page.getByLabel('Loyalty', { exact: true }).press('Enter')
    await saved(page, fixture, before)
    assert.equal(fixture.records.contacts.values.loyalty, 7)
    // A required field emptied is held with its rule until it holds; nothing travels to the CRM.
    const name = page.getByLabel(/^Name\s*\*?$/)
    before = fixture.calls.length
    await name.fill('')
    await name.blur()
    await page.getByText('Required.', { exact: true }).waitFor()
    assert.equal(fixture.calls.length, before, 'An empty required name was sent')
    await page.screenshot({ path: join(shots, `${provider}-${width}-contact-required.png`), fullPage: true })
    await name.fill('Casey Morgan')
    await name.press('Enter')
    await page.getByText('Required.', { exact: true }).waitFor({ state: 'hidden' })
    await page.waitForTimeout(300)
    assert.equal(fixture.calls.length, before, 'Putting back the stored name wrote it again')
    assert.equal(fixture.records.businesses.values.turnover, provider === 'deepcrm' ? 150 : 140,
      'Same-id contact write reached a company')
    await page.getByRole('link', { name: 'Fields', exact: true }).click()
    await page.getByRole('heading', { name: 'Contact custom fields', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Add field', exact: true }).click()
    dialog = page.getByRole('dialog', { name: 'Add field', exact: true })
    await dialog.getByLabel(/^Name\s*\*?$/).fill('Preference')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('list').getByText('Preference', { exact: true }).waitFor()
    await page.goto(`${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`)
    await more(page)
    before = fixture.calls.length
    await page.getByLabel('Preference', { exact: true }).fill('Morning calls')
    await saved(page, fixture, before)
    assert.equal(fixture.records.contacts.values.preference, 'Morning calls', 'Typing that rested was not saved')
    await page.screenshot({ path: join(shots, `${provider}-${width}-contact-custom-values.png`), fullPage: true })
    await walkPerson(page, fixture, provider, width)
    await page.goto(`${adminUrl}/comms/customers/${provider}/external-team/record-1`)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    fixture.setAmbiguousLegacy(true)
    await page.goto(`${adminUrl}/comms/customers/${provider}/external-team/record-1`)
    await page.getByText('Customer record is unavailable.', { exact: true }).waitFor()
    assert.equal(await page.getByLabel('Loyalty', { exact: true }).count(), 0, 'Ambiguous legacy URL picked a team')
    await page.goto(`${adminUrl}/comms/customers/${provider}/${fixture.ids.team}/record-1`)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    await page.goto(`${adminUrl}/comms/businesses`)
    await webClick(page, 'Add business')
    dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
    await assertCoverage(page, `${provider}-${width}-new-business-dialog`, { name: 'Name *', operation: 'fill' })
    assert.equal(await dialog.getByRole('combobox', { name: /Team/ }).count(), 0, 'Global creation had a redundant team selector')
    await webFill(page, 'Name *', 'New Workshop')
    await webClick(page, 'Create business')
    await page.waitForURL('**/created-business')
    await page.getByRole('heading', { name: 'New Workshop', exact: true }).waitFor()
    assert.equal(new URL(page.url()).pathname.endsWith('/created-business'), true,
      'The regular create callback opened the created fixture record')
    if (provider === 'hubspot' && width === 1280) {
      await page.goto(`${adminUrl}/comms/businesses`)
      await page.getByRole('button', { name: 'Add business', exact: true }).click()
      dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
      await dialog.getByLabel(/^Name\s*\*?$/).fill('Uncertain workshop')
      fixture.setUncertainCreate(true)
      const beforeCreate = fixture.calls.length
      await dialog.getByRole('button', { name: 'Create business', exact: true }).click()
      await dialog.getByRole('alert').getByText(/The CRM did not confirm the change/).waitFor()
      assert.equal(fixture.calls.length, beforeCreate + 1, 'An uncertain create was automatically retried')
      assert.equal(fixture.records.businesses.displayName, 'Uncertain workshop', 'Fixture did not model an admitted unknown write')
      assert.equal(await dialog.getByRole('status').count(), 0, 'An uncertain create claimed success')
      await page.screenshot({ path: join(shots, 'crm-uncertain-create.png'), fullPage: true })
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      fixture.setUncertainCreate(false)
      fixture.setAuthorityFailure(true)
      await page.goto(`${adminUrl}/comms/fields/businesses`)
      await page.getByText(/^CRM fields could not be loaded/).waitFor()
      fixture.setAuthorityFailure(false)
      await page.getByRole('button', { name: 'Retry', exact: true }).click()
      await page.getByRole('button', { name: 'Add field', exact: true }).waitFor()
      // The directory hides Add business while the CRM cannot be read, so the read fails once the dialog opens.
      await page.goto(`${adminUrl}/comms/businesses`)
      await page.getByRole('button', { name: 'Add business', exact: true }).waitFor()
      fixture.setAuthorityFailure(true)
      await page.getByRole('button', { name: 'Add business', exact: true }).click()
      dialog = page.getByRole('dialog', { name: 'Add business', exact: true })
      await dialog.getByText(/^CRM fields could not be loaded/).waitFor()
      await page.screenshot({ path: join(shots, 'crm-discovery-failure.png'), fullPage: true })
      fixture.setAuthorityFailure(false)
    }
    assert.deepEqual(errors, [])
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Page overflowed horizontally')
    console.log(`PASS ${provider} at ${width}: business create, fields saved as they change (versions read again, `
      + `conflict, confirmation, held required value, refusal and retry), field definitions, contact values, the person page, redaction`)
  } catch (error) {
    await page.screenshot({ path: join(shots, `${provider}-${width}-failure.png`), fullPage: true })
    console.error(JSON.stringify({ url: page.url(), errors, body: await page.locator('body').innerText() }))
    throw error
  } finally { await context.close() }
}
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/businesses')
  for (const provider of ['hubspot', 'deepcrm']) for (const width of [1280, 390]) await walk(browser, provider, width)
} finally { await browser.close(); await admin.stop() }
