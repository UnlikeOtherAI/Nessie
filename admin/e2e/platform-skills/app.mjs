import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installTransport } from './transport.mjs'
import { verifyDraftRecovery } from './draft-recovery.mjs'
import { verifySkillSaveOwnership } from './save-ownership.mjs'

const output = resolve(process.env.PLATFORM_SKILLS_SCREENSHOT_DIRECTORY ?? 'e2e/platform-skills/screenshots')
const home = '/admin/advanced/skills'
const draftOnly = process.env.PLATFORM_SKILLS_DRAFT_ONLY === '1'
const saveOwnershipOnly = process.env.PLATFORM_SKILLS_SAVE_OWNERSHIP_ONLY === '1'
const publicationAccessOnly = process.env.PLATFORM_SKILLS_PUBLICATION_ACCESS_ONLY === '1'
assert(!(saveOwnershipOnly && publicationAccessOnly), 'Choose one focused Skills journey')
const server = await startAdmin({
  reuseExisting: process.env.PLATFORM_SKILLS_REUSE_SERVER === '1',
  env: { NESSIE_PLATFORM_SKILLS_E2E_FIXTURE: '1' },
})
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of process.env.PLATFORM_SKILLS_VIEWPORTS?.split(',').map(Number) ?? [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, locale: 'en-GB', reducedMotion: 'reduce' })
    const { state, id } = await installTransport(context)
    const page = await context.newPage(), errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => { if(message.type()==='error') console.log('Browser console:',message.text()) })
    page.setDefaultTimeout(20_000)
    const open = async (path = home) => page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
    const visible = (locator) => locator.filter({ visible: true }).first()
    const row = (title) => visible(page.locator('[data-finder-row], tbody tr').filter({ hasText: title }))
    const action = async (name) => {
      await waitForStackSettled(page)
      const button = page.getByRole('button', { name, exact: true }).filter({ visible: true })
      const more = visible(page.getByRole('button', { name: 'More page actions', exact: true }))
      await visible(button.or(more)).waitFor()
      if (await button.count()) { await button.last().click(); return }
      await more.click()
      const menu = page.getByRole('menu')
      await menu.waitFor()
      // The header can move an action out of overflow as the folder loads.
      // A press outside the open menu only dismisses it. Close it before using the toolbar.
      const item = menu.getByText(name, { exact: true })
      await visible(button.or(item)).waitFor()
      if (await item.isVisible()) return item.click()
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      return button.last().click()
    }
    const shoot = async (name) => {
      await waitForStackSettled(page)
      const currentRows = page.locator('[data-phone-navigation-layer="current"]').first().locator('[data-finder-row]')
      if (width === 390 && await currentRows.count()) {
        assert.equal(await currentRows.evaluateAll(rows => rows.every(row => row.getBoundingClientRect().height >= 44)), true, 'Touch rows are at least 44px')
      }
      await page.screenshot({ path: resolve(output, `app-${name}-${width}.png`), fullPage: true, animations: 'disabled' })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
      assert.deepEqual(errors, [], name)
    }
    try {
      if (draftOnly || (!publicationAccessOnly && !saveOwnershipOnly)) {
        await verifyDraftRecovery({ page, state, id, home, open, row, visible, action, shoot })
        if (draftOnly) continue
      }
      if (!publicationAccessOnly) {
        await open('/admin/advanced/super-users')
        await visible(page.locator('.admin-section-links').getByRole('link', { name: 'Skills', exact: true })).click()
        await row('Browser automation').waitFor()
        assert.equal(new URL(page.url()).pathname, home)
        await shoot('library')
        await action('Import skills')
        const importDialog = page.getByRole('dialog')
        await importDialog.getByLabel('Repository commit', { exact: true }).fill('c'.repeat(40))
        await importDialog.getByRole('button', { name: 'Preview skills', exact: true }).click()
        await importDialog.getByText('Imported guidance', { exact: true }).click()
        await importDialog.getByText('Source and license', { exact: true }).waitFor()
        await shoot('import-preview')
        state.failNext = 400
        await importDialog.getByRole('button', { name: 'Import unpublished skills', exact: true }).click()
        await importDialog.getByText('Could not import these skills. Check the commit and try again.', { exact: true }).waitFor()
        assert.equal(await importDialog.getByLabel('Repository commit', { exact: true }).inputValue(), 'c'.repeat(40))
        await importDialog.getByRole('button', { name: 'Import unpublished skills', exact: true }).click()
        await importDialog.waitFor({ state: 'hidden' })
        assert.equal(state.skills.find(item => item.slug === 'import-fixture').publishedReleaseId, null)
        await action('Manage categories')
        let categoryDialog = page.getByRole('dialog')
        await categoryDialog.getByLabel('New category', { exact: true }).fill('Editorial')
        await categoryDialog.getByRole('button', { name: 'Add category', exact: true }).click()
        const createdCategory = categoryDialog.getByRole('group', { name: 'Editorial', exact: true })
        // A category's name saves when it is left; there is no Save.
        assert.equal(await createdCategory.getByRole('button', { name: 'Save details', exact: true }).count(), 0)
        await createdCategory.getByLabel('Name', { exact: true }).fill('Editorial guidance')
        await createdCategory.getByLabel('Name', { exact: true }).press('Enter')
        await categoryDialog.getByRole('group', { name: 'Editorial guidance', exact: true }).waitFor()
        await shoot('categories')
        await categoryDialog.getByRole('group', { name: 'Editorial guidance', exact: true })
          .getByRole('button', { name: 'Archive', exact: true }).click()
        await categoryDialog.getByRole('group', { name: 'Editorial guidance', exact: true }).waitFor({ state: 'hidden' })
        await categoryDialog.getByRole('button', { name: 'Close', exact: true }).last().click()
        await page.getByLabel('Search skills', { exact: true }).fill('Browser')
        await visible(page.getByLabel('Category', { exact: true })).selectOption({ label: 'Browser' })
        await row('Browser automation').waitFor()
        await visible(page.getByRole('button', { name: 'Next page', exact: true })).click()
        await row('Browser guidance 31').waitFor()
        await shoot('skills-page2')
        await visible(page.getByRole('button', { name: 'Previous page', exact: true })).click()
        await row('Browser automation').waitFor()
        assert(state.calls.some(call => call.path.includes('query=Browser')))
        await open(`${home}/${id(1)}`)
        await row('SKILL.md').waitFor()
        await shoot('bundle')
        await verifySkillSaveOwnership({ page, state, action, shoot })
        if (saveOwnershipOnly) continue
      }
      await open(`${home}/${id(1)}`)
      await row('SKILL.md').waitFor()
      state.reviewState = 'blocked'
      await page.reload()
      await page.getByText('Check: Needs changes', { exact: true }).last().waitFor()
      const disabledPublish = page.getByRole('button', { name: 'Publish skill', exact: true }).filter({ visible: true })
      if (await disabledPublish.count()) assert.equal(await disabledPublish.first().isEnabled(), false)
      await page.getByTestId('catalogue-check-details').getByText('Check details', { exact: true }).click()
      await page.getByTestId('catalogue-check-details').getByRole('button', { name: 'references/Guide with é.md' }).waitFor()
      await shoot('blocked-check')
      state.reviewState = 'unavailable'
      await page.reload()
      await page.getByText('Check: Check unavailable', { exact: true }).last().waitFor()
      await shoot('unavailable-check')
      state.reviewState = 'clean'
      await page.reload()
      await row('SKILL.md').waitFor()
      await row('SKILL.md').click()
      await page.getByText('Start with the page.', { exact: false }).last().waitFor()
      await shoot('detail')
      await visible(page.locator('[data-phone-navigation-layer="current"] header')
        .getByRole('button', { name: 'Skills', exact: true })).click()
      await row('SKILL.md').waitFor()
      await row('SKILL.md').click()
      await page.getByRole('link', { name: 'linked reference', exact: true }).waitFor()
      await page.getByRole('link', { name: 'linked reference', exact: true }).click()
      await page.getByText('Inspect the current page before acting.', { exact: true }).last().waitFor()
      assert.equal(new URL(page.url()).pathname, `${home}/${id(1)}/pages/${id(72)}`)
      await visible(page.getByRole('button', { name: /Back/ })).click()
      await page.getByRole('link', { name: 'linked reference', exact: true }).waitFor()
      await page.reload()
      await page.getByRole('link', { name: 'linked reference', exact: true }).waitFor()
      await action('Edit')
      await page.getByLabel('Markdown source', { exact: true }).fill('# Browser automation\n\nUpdated browser guidance.')
      await page.getByLabel('Folder', { exact: true }).selectOption(id(71))
      state.failNext = 400
      await action('Save version')
      await page.getByText('Could not save the skill.', { exact: true }).last().waitFor()
      state.failNext = 409
      await action('Save version')
      await page.getByText(/This skill changed. Refresh before saving/).last().waitFor()
      assert.equal(await page.getByLabel('Markdown source', { exact: true }).inputValue(),
        '# Browser automation\n\nUpdated browser guidance.')
      await shoot('conflict')
      await action('Save version')
      await page.getByText('Updated browser guidance.', { exact: true }).last().waitFor()
      assert.equal(state.pages[0].parentPageId, id(71), 'Existing document location persists')
      assert.equal(state.calls.filter((call) => call.method === 'PATCH').at(-1).body.parentPageId, id(71))
      await action('Version history')
      await page.getByRole('dialog').waitFor()
      await page.getByRole('radio', { name: 'v24', exact: true }).click()
      assert.equal(await page.getByRole('button', { name: /Download/ }).count(), 0)
      await shoot('history')
      await page.getByRole('dialog').getByRole('button', { name: 'Next page', exact: true }).click()
      await page.getByRole('radio', { name: 'v1', exact: true }).waitFor()
      await page.getByRole('radio', { name: 'v1', exact: true }).click()
      await action('Restore as new version')
      await page.getByText('Earlier guidance restored as a new version. Publish when ready.', { exact: true }).last().waitFor()
      assert.equal(state.pages[0].latestVersion.body, '# Earlier browser guidance\n\nRead before acting.')
      await action('Edit')
      await page.getByLabel('Folder', { exact: true }).selectOption('')
      await action('Save version')
      await page.getByText('Version saved. Publish the skill when ready.', { exact: true }).last().waitFor()
      assert.equal(state.pages[0].parentPageId, null, 'SKILL.md is returned to the bundle root before publication')
      await action('Check content')
      await action('Publish skill')
      await page.getByText('Skill published. Agents can load this guidance.', { exact: true }).last().waitFor()
      assert.equal(state.skills[0].publishedReleaseId, id(900), 'Raw releaseId receipt accepted')
      await open(`${home}/${id(1)}`)
      await row('references').click()
      await action('Edit folder')
      await page.getByLabel('Document title', { exact: true }).fill('guides')
      await action('Save')
      await page.getByRole('heading', { name: 'guides', exact: true }).waitFor()
      assert.equal(state.pages[1].title, 'guides')
      await open(`${home}/${id(1)}`)
      await action('New folder')
      await page.getByLabel('Folder name', { exact: true }).fill('archive')
      await page.getByLabel('Folder name', { exact: true }).press('Enter')
      await row('archive').waitFor()
      await row('guides').click()
      await action('Edit folder')
      const archive = state.pages.find((item) => item.title === 'archive')
      await page.getByLabel('Folder', { exact: true }).selectOption(archive.id)
      await action('Save')
      await page.getByRole('heading', { name: 'guides', exact: true }).waitFor()
      assert.equal(state.pages[1].parentPageId, archive.id, 'Existing folder move persists')
      await open(`${home}/${id(1)}`)
      await action('Skill details')
      // The details save as they change: the category when chosen, the approval when pressed.
      const details = page.getByRole('dialog')
      await details.getByLabel('Category', { exact: true }).selectOption({ label: 'Authoring' })
      await details.getByRole('switch', { name: 'Approve this version for Nessie', exact: true }).click()
      await details.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
      await shoot('endorsement')
      assert.equal(state.skills[0].category, 'Authoring')
      assert.equal(state.skills[0].endorsed, true)
      await details.getByRole('button', { name: 'Close', exact: true }).last().click()
      await details.waitFor({ state: 'hidden' })
      await action('Unpublish skill')
      await page.getByRole('dialog').getByRole('button', { name: 'Unpublish skill', exact: true }).click()
      await page.getByText('Skill unpublished. Agents can no longer load it.', { exact: true }).last().waitFor()
      assert.equal(state.skills[0].publishedReleaseId, null, 'Raw unpublished receipt accepted')
      await shoot('unpublished')
      await row('archive').click()
      await page.getByRole('heading', { name: 'archive', exact: true }).waitFor()
      await action('Archive')
      await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click()
      await page.getByText('Item archived. Publish the remaining guidance when ready.', { exact: true }).last().waitFor()
      assert.equal(state.calls.filter((call) => call.method === 'PATCH').at(-1).body.status, 'archived')
      assert.equal(await row('archive').count(), 0)
      await shoot('archived')
      await open()
      await visible(page.getByRole('button', { name: 'New skill', exact: true })).waitFor()
      await action('New skill')
      await page.getByLabel('Name', { exact: true }).fill('Write reports')
      await page.getByLabel('When should an agent use it?', { exact: true }).fill('When a person asks for a report.')
      await page.getByRole('dialog').getByLabel('Category', { exact: true }).selectOption({ label: 'Authoring' })
      await action('Write instructions')
      await page.getByLabel('Document title', { exact: true }).waitFor()
      assert.equal(await page.getByLabel('Document title', { exact: true }).inputValue(), 'SKILL.md')
      await page.getByLabel('Markdown source', { exact: true }).fill('# Reports\n\nStart with the conclusion.')
      await shoot('create')
      await action('Save version')
      await page.getByText('Start with the conclusion.', { exact: true }).last().waitFor()
      assert(state.pages.some((item) => item.skillId === id(500) && item.title === 'SKILL.md'))
      await action('Edit')
      await visible(page.getByRole('heading', { name: 'Edit document', exact: true })).waitFor()
      await waitForStackSettled(page)
      // The stack keeps the new-document form mounted behind the current editor.
      // Revoke access after editing, so it is the save that tests the denial.
      const currentSource = page.getByLabel('Markdown source', { exact: true })
        .and(page.locator('textarea:not([inert] *)'))
      assert.equal(await currentSource.inputValue(), '# Reports\n\nStart with the conclusion.')
      await currentSource.fill('Unsaved words')
      state.denied = true
      await action('Save version')
      await visible(page.getByText('Platform superuser access required', { exact: true })).last().waitFor()
      await page.getByLabel('Markdown source').first().waitFor({ state: 'detached' })
      assert.equal(await page.getByLabel('Markdown source').count(), 0, 'Revocation removes loaded private body')
      await shoot('revoked')
      state.denied = false; state.empty = true
      await open()
      await page.getByText('Add the first skill', { exact: true }).last().waitFor()
      await shoot('empty')
      state.empty = false
      for (const role of ['owner', 'admin', 'member']) {
        state.superAdmin = false; state.role = role; state.calls.length = 0
        for (const at of [home, `${home}/${id(1)}/pages/${id(70)}`]) {
          // SuperAdminRoute refuses both URLs before the editor mounts.
          await open(at)
          await visible(page.getByText('Instance super-admin access required', { exact: true })).waitFor()
          assert.equal(await page.getByRole('link', { name: 'Skills', exact: true }).count(), 0)
          assert.deepEqual(state.calls, [], `${role} receives no platform reads`)
        }
      }
      await shoot('denied')
    } catch (error) {
      await page.screenshot({ path: resolve(output, `app-failure-${width}.png`), fullPage: true })
      console.log('Failure', page.url(), errors, state.calls.slice(-5), await page.locator('body').innerText())
      throw error
    } finally { await context.close() }
  }
  const scope = draftOnly ? 'draft recovery' : saveOwnershipOnly ? 'introduction and save ownership'
    : publicationAccessOnly ? 'authoring, history, publication and access'
      : 'introduction, save ownership, authoring, history, publication and access'
  console.log(`Real Skills ${scope} journey passed: ${output}`)
} finally {
  await browser.close()
  if (process.env.PLATFORM_SKILLS_KEEP_SERVER !== '1') await stopProcess(server)
}
