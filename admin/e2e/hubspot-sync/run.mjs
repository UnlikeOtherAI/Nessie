#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createSyncFixture } from './fixtures.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots =
  process.env.HUBSPOT_SYNC_SHOTS_DIR ||
  join(homedir(), '.nessie', 'testing', 'hubspot-sync-20260930', 'screenshots')
const locales = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/i18n/locales')
const open = async (browser, fixture, width = 1440, locale = 'en-GB') => {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  await context.addInitScript((language) => {
    localStorage.setItem('nessie.admin.token', 'hubspot-sync-e2e-token')
    localStorage.setItem('nessie.language', language)
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  }, locale)
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  const page = await context.newPage(),
    errors = []
  page.setDefaultTimeout(20_000)
  page.setDefaultNavigationTimeout(60_000)
  page.on('pageerror', (error) => errors.push(String(error)))
  return { context, page, errors }
}
const shot = (page, name) => page.screenshot({ path: join(shots, name + '.png'), fullPage: true })
const visit = (page, pathname = '/settings/hubspot') =>
  page.goto(adminUrl + pathname, { waitUntil: 'domcontentloaded' })
const chooseDirection = async (page, groupLabel, label) => {
  const fieldset = page.locator('fieldset').filter({
    has: page.locator('legend').filter({ hasText: groupLabel }),
  })
  await fieldset.waitFor()
  const trigger = fieldset.getByRole('button', { name: groupLabel, exact: true })
  if (await trigger.count()) {
    await trigger.click()
    await page.getByRole('option', { name: label, exact: true }).click()
  } else await fieldset.getByRole('radio', { name: label, exact: true }).click()
}
const direction = (page, group, label) => chooseDirection(page, `${group} sync direction`, label)
const groupRow = (page, group) =>
  page
    .locator('div.border-b')
    .filter({ has: page.getByRole('heading', { name: group, exact: true }) })
    .first()
const article = (page, label) =>
  page.locator('article').filter({ has: page.getByRole('heading', { name: label, exact: true }) })
// Directions and mappings save as they change: there is no Save, and the line says when the last change landed.
const save = async (page) => {
  assert.equal(await page.getByRole('button', { name: 'Save directions', exact: true }).count(), 0)
  await page.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
}
const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = withShellBoot(await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
  }))
  try {
    await warmAdmin(browser, '/settings/hubspot')
    if (process.env.HUBSPOT_SYNC_GATES_ONLY === '1') {
      const ordinaryFixture = createSyncFixture({ superAdmin: false }),
        ordinary = await open(browser, ordinaryFixture)
      try {
        await visit(ordinary.page, '/comms/crm-settings')
        await ordinary.page.getByRole('heading', { name: 'Customer records', exact: true }).waitFor()
        assert.equal(
          await ordinary.page.getByRole('link', { name: 'Configure HubSpot ↔ DeepCRM sync', exact: true }).count(),
          0,
        )
        for (const pathname of ['/settings/hubspot', '/admin/personal/hubspot']) {
          await visit(ordinary.page, pathname)
          await ordinary.page.getByText('Instance super-admin access required', { exact: true }).waitFor()
          assert.equal(await ordinary.page.getByLabel('HubSpot access token', { exact: true }).count(), 0)
        }
        assert.equal(ordinaryFixture.calls.filter((call) => call.pathname.startsWith('/api/hubspot-sync')).length, 0)
      } finally {
        await ordinary.context.close()
      }

      const authorizedFixture = createSyncFixture({ superAdmin: true }),
        authorized = await open(browser, authorizedFixture)
      try {
        await visit(authorized.page, '/comms/crm-settings')
        const doorway = authorized.page.getByRole('link', {
          name: 'Configure HubSpot ↔ DeepCRM sync', exact: true,
        })
        await doorway.waitFor()
        await doorway.click({ noWaitAfter: true })
        await authorized.page.waitForURL((url) => url.pathname === '/settings/hubspot')
        await authorized.page.getByRole('heading', { name: 'HubSpot sync', exact: true }).waitFor()
        assert.deepEqual(authorized.errors, [])
      } finally {
        await authorized.context.close()
      }
      console.log('HubSpot super-admin gate browser checks passed.')
      return
    }
    const ordinaryFixture = createSyncFixture({ superAdmin: false }),
      ordinary = await open(browser, ordinaryFixture)
    try {
      await visit(ordinary.page, '/comms/crm-settings')
      await ordinary.page.getByRole('heading', { name: 'Customer records', exact: true }).waitFor()
      assert.equal(
        await ordinary.page.getByRole('link', { name: 'Configure HubSpot ↔ DeepCRM sync', exact: true }).count(),
        0,
        'ordinary members must not see the HubSpot configuration doorway',
      )
      for (const pathname of ['/settings/hubspot', '/admin/personal/hubspot']) {
        await visit(ordinary.page, pathname)
        await ordinary.page.getByText('Instance super-admin access required', { exact: true }).waitFor()
        assert.equal(await ordinary.page.getByLabel('HubSpot access token', { exact: true }).count(), 0)
      }
      assert.equal(
        ordinaryFixture.calls.filter((call) => call.pathname.startsWith('/api/hubspot-sync')).length,
        0,
        'the gated page must not request HubSpot sync data',
      )
    } finally {
      await ordinary.context.close()
    }
    const fixture = createSyncFixture(),
      { context, page, errors } = await open(browser, fixture)
    try {
      await visit(page, '/comms/crm-settings')
      await page.getByRole('link', { name: 'Configure HubSpot ↔ DeepCRM sync', exact: true })
        .click({ noWaitAfter: true })
      await page.waitForURL(
        (url) => url.pathname === '/settings/hubspot' && url.searchParams.get('team') === fixture.ids.team,
      )
      await page.getByRole('heading', { name: 'HubSpot sync', exact: true }).waitFor()
      const token = page.getByLabel('HubSpot access token', { exact: true })
      assert.equal(await token.getAttribute('type'), 'password')
      await token.fill('fixture-secret-never-a-real-token')
      assert.equal(
        await page.getByRole('button', { name: 'Connect HubSpot', exact: true }).isDisabled(),
        true,
      )
      await page.getByLabel('This HubSpot portal is dedicated', { exact: false }).check()
      await shot(page, 'connection-desktop')
      await page.getByLabel('Key type', { exact: true }).selectOption('personal_access_key')
      const personalKey = page.getByLabel('HubSpot personal access key', { exact: true })
      assert.equal(await personalKey.getAttribute('type'), 'password')
      assert.equal(await personalKey.inputValue(), '')
      await personalKey.fill('fixture-personal-key-never-a-real-token')
      fixture.refuse('HUBSPOT_RECONNECT_REQUIRED')
      await page.getByRole('button', { name: 'Connect HubSpot', exact: true }).click()
      await page.getByText('Connect or reconnect HubSpot with a working key or access token.', { exact: true }).waitFor()
      assert.equal(await page.getByText('Connected to HubSpot portal 12345.', { exact: true }).count(), 0)
      await shot(page, 'personal-key-refusal-desktop')
      fixture.refuse('HUBSPOT_SCOPE_REQUIRED')
      await page.getByRole('button', { name: 'Connect HubSpot', exact: true }).click()
      await page.getByText('Grant the token access to the selected CRM objects and properties.', { exact: false }).waitFor()
      await page.getByRole('button', { name: 'Connect HubSpot', exact: true }).click()
      await page.getByText('Connected to HubSpot portal 12345.', { exact: true }).waitFor()
      const connectionCall = JSON.parse(fixture.calls.filter((call) => call.pathname.endsWith('/connection')).at(-1).body)
      assert.equal(connectionCall.source, 'personal_access_key')
      assert.equal(connectionCall.personalAccessKey, 'fixture-personal-key-never-a-real-token')
      await direction(page, 'Contacts', 'Both ways')
      await direction(page, 'Companies', 'To HubSpot')
      await direction(page, 'Email history', 'From HubSpot')
      await save(page)
      const saved = JSON.parse(fixture.calls.filter((call) => call.pathname.endsWith('/config')).at(-1).body)
      assert.equal(saved.groups.contacts.direction, 'both')
      assert.equal(saved.groups.companies.direction, 'to_hubspot')
      assert.equal(saved.groups.emails.direction, 'from_hubspot')
      const deals = groupRow(page, 'Deals')
      await deals.locator('summary').click()
      await deals.getByLabel('Qualified', { exact: true }).selectOption('new')
      await deals.getByLabel('Currency code', { exact: true }).fill('GBP')
      await deals.getByLabel('Add a DeepCRM field', { exact: true }).selectOption('customer_code')
      await deals.getByLabel('Add a HubSpot property', { exact: true }).selectOption('customer_code')
      await deals.getByRole('button', { name: 'Add mapping', exact: true }).click()
      await direction(page, 'Deals', 'Both ways')
      await deals.getByRole('button', { name: 'Prepare sync fields', exact: true }).click()
      await save(page)
      await shot(page, 'directions-and-mappings-desktop')
      await deals.locator('summary').click()
      await page.getByRole('button', { name: 'Preview sync', exact: true }).click()
      await page.getByRole('heading', { name: 'Review sync', exact: true }).waitFor()
      const anna = article(page, 'Anna Novak'),
        email = article(page, 'Original launch email')
      await anna.getByText('Acme Praha', { exact: true }).first().waitFor()
      await anna.getByText('Vega Systems', { exact: true }).waitFor()
      await anna.getByRole('button', { name: /Anna Nováková/ }).click()
      await anna.getByRole('button', { name: 'Link these records', exact: true }).click()
      await anna
        .getByRole('radiogroup', { name: 'title', exact: true })
        .getByRole('radio', { name: 'Use HubSpot', exact: true })
        .click()
      await anna.getByRole('button', { name: 'Link these records', exact: true }).click()
      await email.locator('summary').click()
      await email.getByText('2021-01-01T09:00:00Z', { exact: true }).waitFor()
      await email
        .getByText('HubSpot email imports go to DeepCRM activity history.', { exact: false })
        .waitFor()
      await shot(page, 'matching-and-historical-email-desktop')
      assert.equal(
        await page.locator('img[src*="tracker.example"]').count(),
        0,
        'historical HTML executed in the preview',
      )
      await email.getByRole('button', { name: 'Create a separate record', exact: true }).click()
      const sync = page.getByRole('button', { name: 'Sync now', exact: true })
      await sync.waitFor()
      await sync.click()
      await page.getByRole('heading', { name: 'Sync complete', exact: true }).waitFor()
      await shot(page, 'completed-desktop')
      // Explicit recovery controls and fresh previews after reload.
      fixture.pauseNext()
      await page.getByRole('button', { name: 'Preview sync', exact: true }).click()
      await page.getByRole('heading', { name: 'Sync paused', exact: true }).waitFor()
      await page.getByText('HubSpot is rate limiting requests.', { exact: false }).waitFor()
      await page.reload()
      await page.getByRole('button', { name: 'Resume', exact: true }).click()
      await page.getByRole('heading', { name: 'Review sync', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Stop', exact: true }).click()
      fixture.pauseNext('SCAN_INCOMPLETE')
      await page.getByRole('button', { name: 'Preview sync', exact: true }).click()
      await page.getByRole('heading', { name: 'Sync paused', exact: true }).waitFor()
      await page.getByText('The preview has more records to read.', { exact: false }).waitFor()
      await page.getByRole('heading', { name: 'Sync paused', exact: true }).scrollIntoViewIfNeeded()
      await shot(page, 'scan-window-resume')
      await page.reload()
      await page.getByRole('button', { name: 'Resume', exact: true }).click()
      await page.getByRole('heading', { name: 'Review sync', exact: true }).waitFor()
      fixture.stale()
      await page.reload()
      await article(page, 'Anna Novak').getByText('Preview changed', { exact: false }).waitFor()
      await article(page, 'Anna Novak').getByRole('button', { name: 'Refresh preview', exact: true }).click()
      fixture.unknown()
      await page.reload()
      const unknown = article(page, 'Anna Novak')
      await unknown.getByText('Reconcile delivery', { exact: false }).waitFor()
      assert.equal(
        await unknown.getByRole('button', { name: 'Create a separate record', exact: true }).count(),
        0,
      )
      await unknown.getByLabel('Find another record', { exact: true }).selectOption('recordId')
      await unknown.getByLabel('Record ID', { exact: true }).fill(fixture.ids.candidate)
      await unknown.getByRole('button', { name: 'Search', exact: true }).click()
      await unknown.getByText('There are more matches.', { exact: false }).waitFor()
      await unknown.getByRole('button', { name: /Anna Nováková/ }).click()
      await shot(page, 'unknown-delivery-reconcile')
      await page.getByRole('button', { name: 'Stop', exact: true }).click()
      await page.getByRole('heading', { name: 'Sync stopped', exact: true }).waitFor()
      fixture.inherited()
      await page.reload()
      await page.getByRole('button', { name: 'Resume as me and review', exact: true }).click()
      await page.getByRole('heading', { name: 'Review sync', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Stop', exact: true }).click()
      await page.getByRole('button', { name: 'Update connection', exact: true }).click()
      await page.getByRole('button', { name: 'Use the connection from Clients', exact: true }).click()
      const reuse = fixture.calls.find(
        (call) => call.pathname.endsWith('/connection') && call.body?.includes('clients_connection'),
      )
      assert.deepEqual(JSON.parse(reuse.body), { source: 'clients_connection' })
      // Drafts cannot follow a person into another entitled team.
      await page.getByRole('button', { name: 'Update connection', exact: true }).click()
      await page.getByLabel('HubSpot access token', { exact: true }).fill('discard-this-team-draft-token')
      await page.getByLabel('Team', { exact: true }).selectOption(fixture.ids.otherTeam)
      await page.getByRole('button', { name: 'Update connection', exact: true }).click()
      assert.equal(await page.getByLabel('HubSpot access token', { exact: true }).inputValue(), '')
      await visit(page, '/settings/hubspot?team=bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
      await page.getByRole('alert').filter({ hasText: 'This team is unavailable to your account.' }).waitFor()
      assert.equal(await page.getByLabel('HubSpot access token', { exact: true }).count(), 0)
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.allUnhandled(), [])
    } catch (error) {
      await shot(page, 'failure')
      process.stderr.write(JSON.stringify(errors) + '\n')
      process.stderr.write((await page.locator('body').innerText()).slice(-5000) + '\n')
      throw error
    } finally {
      await context.close()
    }
    for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
      const words = JSON.parse(await readFile(join(locales, locale, 'hubspotSync.json'), 'utf8'))
      const phoneFixture = createSyncFixture({ connected: true })
      const phone = await open(browser, phoneFixture, 390, locale)
      try {
        await visit(phone.page)
        await phone.page.getByRole('heading', { name: words.title, exact: true }).waitFor()
        await phone.page.getByRole('button', { name: words.connection.replace, exact: true }).click()
        await phone.page.getByLabel(words.connection.keyType, { exact: true }).selectOption('personal_access_key')
        const personalInput = phone.page.getByLabel(words.connection.personalToken, { exact: true })
        assert.equal(await personalInput.getAttribute('type'), 'password')
        await personalInput.fill('fixture-personal-key-never-a-real-token')
        await shot(phone.page, `personal-key-phone-${locale}`)
        const outsideConnection = await phone.page.locator('form input, form select').evaluateAll((nodes) =>
          nodes.some((node) => {
            const box = node.getBoundingClientRect()
            return box.left < 0 || box.right > innerWidth + 1
          }),
        )
        assert.equal(outsideConnection, false, `${locale} clips the personal-key connection form`)
        await phone.page.getByRole('button', { name: words.cancel, exact: true }).click()
        await chooseDirection(
          phone.page,
          words.directions.label.replace('{{group}}', words.groups.contacts),
          words.directions.both,
        )
        await shot(phone.page, `directions-phone-${locale}`)
        const overflow = await phone.page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth + 1,
        )
        assert.equal(overflow, false, `${locale} has horizontal overflow`)
        const clipped = await phone.page.locator('fieldset').evaluateAll((fields) =>
          fields.some((field) => {
            const box = field.getBoundingClientRect()
            return box.left < 0 || box.right > innerWidth + 1
          }),
        )
        assert.equal(clipped, false, `${locale} clips a direction control`)
        const teamBox = await phone.page.getByLabel(words.team, { exact: true }).boundingBox()
        assert.ok(
          teamBox && teamBox.x >= 0 && teamBox.x + teamBox.width <= 391,
          `${locale} shifted the settings body sideways`,
        )
        if (locale === 'en-GB') {
          const deals = groupRow(phone.page, 'Deals')
          await deals.locator('summary').click()
          await deals.getByLabel('Currency code', { exact: true }).waitFor()
          await deals.getByLabel('Currency code', { exact: true }).scrollIntoViewIfNeeded()
          await shot(phone.page, 'field-mappings-phone')
          const mappingOutside = await deals.locator('input, select').evaluateAll((nodes) =>
            nodes.some((node) => {
              const box = node.getBoundingClientRect()
              return box.left < 0 || box.right > innerWidth + 1
            }),
          )
          assert.equal(mappingOutside, false, 'phone field mapping controls extend beyond the viewport')
          await deals.locator('summary').click()
          await direction(phone.page, 'Email history', 'From HubSpot')
          await save(phone.page)
          await phone.page.getByRole('button', { name: 'Preview sync', exact: true }).click()
          const anna = article(phone.page, 'Anna Novak')
          await anna.getByRole('button', { name: /Anna Nováková/ }).click()
          await anna.getByRole('button', { name: 'Link these records', exact: true }).click()
          await anna.getByText('Both CRMs have different values.', { exact: false }).waitFor()
          await anna.getByText('Acme Praha', { exact: true }).first().scrollIntoViewIfNeeded()
          await shot(phone.page, 'matching-phone')
          const email = article(phone.page, 'Original launch email')
          await email.locator('summary').click()
          await email.getByText('2021-01-01T09:00:00Z', { exact: true }).scrollIntoViewIfNeeded()
          await shot(phone.page, 'historical-email-phone')
          const outside = await phone.page.locator('article, fieldset, pre, input, select').evaluateAll(
            (nodes) => nodes.filter((node) => node.getClientRects().length).some((node) => {
              const box = node.getBoundingClientRect()
              return box.left < 0 || box.right > innerWidth + 1
            }),
          )
          assert.equal(outside, false, 'phone review or field mappings extend beyond the viewport')
          assert.deepEqual(phoneFixture.allUnhandled(), [])
        }
        assert.deepEqual(phone.errors, [])
      } catch (error) {
        await shot(phone.page, `failure-phone-${locale}`)
        process.stderr.write(JSON.stringify({ locale, errors: phone.errors,
          unhandled: phoneFixture.allUnhandled() }) + '\n')
        process.stderr.write((await phone.page.locator('body').innerText()).slice(-5000) + '\n')
        throw error
      } finally {
        await phone.context.close()
      }
    }
    const memberFixture = createSyncFixture({ connected: true, member: true })
    const member = await open(browser, memberFixture)
    try {
      await visit(member.page)
      await member.page
        .getByText('A team owner or admin can change this connection and run sync.', { exact: true })
        .waitFor()
      assert.equal(await member.page.getByRole('button', { name: 'Preview sync', exact: true }).count(), 0)
      assert.equal(
        await member.page.getByRole('radio', { name: 'Both ways', exact: true }).first().isDisabled(),
        true,
      )
      await shot(member.page, 'member-read-only')
    } finally {
      await member.context.close()
    }
    const repairFixture = createSyncFixture({ connected: true })
    repairFixture.schemaError('DEEPCRM_ACTIVITY_TEMPLATE_REQUIRED')
    const repair = await open(browser, repairFixture)
    try {
      await visit(repair.page)
      await groupRow(repair.page, 'Email history').locator('summary').click()
      await repair.page.getByRole('alert').filter({ hasText: 'system activity template' }).waitFor()
      await shot(repair.page, 'missing-activity-template-repair')
    } finally {
      await repair.context.close()
    }
    console.log(`HubSpot sync browser flows passed. Screenshots: ${shots}`)
  } finally {
    await browser.close()
    await admin.stop()
  }
}
await run()
