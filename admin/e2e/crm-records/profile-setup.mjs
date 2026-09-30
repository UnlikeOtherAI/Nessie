import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCommsPage } from '../comms/page.mjs'
import { createSetupFixture } from './profile-setup-fixture.mjs'

const words = (locale) => JSON.parse(readFileSync(new URL(`../../src/i18n/locales/${locale}/commsCrm.json`,
  import.meta.url), 'utf8'))
const hasNoOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const open = async (browser, provider, mode, width, locale, adminUrl) => {
  const fixture = createSetupFixture(provider, mode)
  const { page, context } = await createCommsPage(browser, fixture, width, 1000)
  await context.addInitScript((language) => localStorage.setItem('nessie.language', language), locale)
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(`${adminUrl}/comms/profile-model/${provider}/${fixture.ids.team}`)
  const copy = words(locale)
  await page.getByRole('heading', { name: copy.profiles.setup.title, exact: true }).waitFor()
  await page.getByRole('button', { name: copy.profiles.setup.review, exact: true }).waitFor()
  return { fixture, page, context, errors, copy }
}

export const walkProfileSetup = async ({ browser, adminUrl, shots }) => {
  for (const provider of ['hubspot', 'deepcrm']) for (const width of [1440, 390]) {
    const { fixture, page, context, errors, copy } = await open(browser, provider, 'resume', width, 'en-GB', adminUrl)
    try {
      assert.equal(fixture.commands.length, 0, 'Reading setup mutated the CRM')
      const apply = page.getByRole('button', { name: copy.profiles.setup.install, exact: true })
      assert.equal(await apply.count(), 0, 'Setup could be installed before a review')
      await page.getByRole('button', { name: copy.profiles.setup.review, exact: true }).click()
      await page.getByText('Locations record type', { exact: true }).waitFor()
      assert.equal(fixture.commands.length, 1, 'Review issued writes')
      await page.getByRole('combobox', { name: copy.profiles.roles.location, exact: true })
        .selectOption(fixture.objects.location)
      await apply.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: copy.profiles.setup.review, exact: true }).click()
      await apply.click()
      if (provider === 'deepcrm') {
        await page.getByRole('status').getByText('Create the reviewed location definition?', { exact: true }).waitFor()
        assert.equal(fixture.commands.filter((command) => command.path.endsWith('/advance')).length, 1,
          'The browser accepted native confirmation automatically')
      } else {
        await page.getByRole('alert').waitFor()
        assert.equal(fixture.commands.filter((command) => command.path.endsWith('/advance')).length, 1,
          'An ambiguous native write was automatically retried')
      }
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByRole('status').getByText(/1\/3|2\/3/).waitFor()
      await page.screenshot({ path: join(shots, `${provider}-${width}-setup-resume.png`), fullPage: true })
      await page.getByRole('button', { name: provider === 'deepcrm' ? copy.fields.confirm : copy.profiles.setup.resume,
        exact: true }).click()
      await page.getByRole('status').getByText(/Client profiles configured.*3\/3/).waitFor()
      assert.equal(fixture.commands.filter((command) => command.path.endsWith('/install')).length, 1)
      await page.getByRole('link', { name: copy.profiles.objects, exact: true }).last().click()
      await page.getByRole('link', { name: 'Locations', exact: true }).waitFor()
      await page.screenshot({ path: join(shots, `${provider}-${width}-setup-complete.png`), fullPage: true })
      assert(await hasNoOverflow(page))
      assert.deepEqual(errors, [])
      console.log(`PASS ${provider} ${width} setup: reviewed mapping, manual continuation, reload and native record doorway`)
    } finally { await context.close() }
  }
  for (const locale of ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']) {
    const { fixture, page, context, errors, copy } = await open(browser, 'hubspot', 'unsupported', 390, locale, adminUrl)
    try {
      await page.getByText(`${copy.profiles.setup.capabilities.objectDefinition}: `
        + copy.profiles.setup.capabilityStates.unsupported, { exact: true }).waitFor()
      assert(await page.getByRole('button', { name: copy.profiles.newObject, exact: true }).isDisabled())
      await page.getByRole('button', { name: copy.profiles.setup.review, exact: true }).click()
      await page.getByText(copy.profiles.setup.conflicts, { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: copy.profiles.setup.install, exact: true }).count(), 0)
      assert.equal(fixture.commands.length, 1, 'Unsupported capability wrote definitions')
      await page.screenshot({ path: join(shots, `setup-unsupported-${locale}-390.png`), fullPage: true })
      assert(await hasNoOverflow(page), `Setup overflowed at 390px in ${locale}`)
      assert.deepEqual(errors, [])
    } finally { await context.close() }
  }
  for (const mode of ['unauthorized', 'approval']) {
    const { fixture, page, context, copy } = await open(browser, 'deepcrm', mode, 390, 'en-GB', adminUrl)
    try {
      await page.getByRole('button', { name: copy.profiles.setup.review, exact: true }).click()
      if (mode === 'unauthorized') {
        await page.getByText(`${copy.profiles.setup.capabilities.objectDefinition}: `
          + copy.profiles.setup.capabilityStates.unauthorized, { exact: true }).waitFor()
        assert.equal(await page.getByRole('button', { name: copy.profiles.setup.install, exact: true }).count(), 0)
      } else {
        await page.getByRole('button', { name: copy.profiles.setup.install, exact: true }).click()
        await page.getByRole('status').getByText('Approve the additions in your CRM.', { exact: true }).waitFor()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.getByRole('status').getByText('Approve the additions in your CRM.', { exact: true }).waitFor()
        assert.equal(await page.getByRole('button', { name: copy.fields.confirm, exact: true }).count(), 0)
        assert.equal(await page.getByRole('button', { name: copy.profiles.setup.resume, exact: true }).count(), 0)
        assert.equal(fixture.commands.filter((command) => command.path.endsWith('/advance')).length, 1)
      }
    } finally { await context.close() }
  }
  const { fixture, page, context, copy } = await open(browser, 'hubspot', 'resume', 390, 'en-GB', adminUrl)
  try {
    fixture.setConfigure(false)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText(copy.fields.adminRequired, { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: copy.profiles.setup.review, exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: copy.profiles.newObject, exact: true }).count(), 0)
    assert.equal(fixture.commands.length, 0, 'A reader wrote profile definitions')
  } finally { await context.close() }
  console.log('PASS setup capability/refusal/approval states, reader permissions and all seven locales')
}
