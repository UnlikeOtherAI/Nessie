import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installTransport } from './transport.mjs'

const output = resolve(process.env.PLATFORM_SKILLS_SCREENSHOT_DIRECTORY ?? 'e2e/platform-skills/screenshots')
const server = await startAdmin({ reuseExisting: process.env.PLATFORM_SKILLS_REUSE_SERVER === '1' })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const locale of process.env.PLATFORM_SKILLS_LOCALES?.split(',') ?? ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const copy = JSON.parse(await readFile(resolve(`src/i18n/locales/${locale}/platformSkills.json`), 'utf8'))
    const agentCopy = JSON.parse(await readFile(resolve(`src/i18n/locales/${locale}/agentPage.json`), 'utf8'))
    const shellCopy = JSON.parse(await readFile(resolve(`src/i18n/locales/${locale}/shell.json`), 'utf8'))
    for (const width of process.env.PLATFORM_SKILLS_VIEWPORTS?.split(',').map(Number) ?? [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
        locale, reducedMotion: 'reduce' })
      const { state } = await installTransport(context)
      await context.addInitScript(language => localStorage.setItem('nessie.language', language), locale)
      const page = await context.newPage(), errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.setDefaultTimeout(20_000)
      const open = path => page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const shoot = async name => {
        await waitForStackSettled(page)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${locale} ${name}`)
        await page.screenshot({ path: resolve(output, `skills-${name}-${locale}-${width}.png`), fullPage: true, animations: 'disabled' })
        assert.deepEqual(errors, [])
      }
      try {
        await open('/admin/advanced/skills')
        await page.getByLabel(copy.search, { exact: true }).filter({ visible: true }).first().waitFor()
        await shoot('library')
        await open(`/admin/agents/${state.agent.id}?tab=skills`)
        const mode = page.getByLabel(copy.catalogueMode, { exact: true }).filter({ visible: true }).first()
        await mode.waitFor()
        await page.getByText('Unslop', { exact: true }).first().waitFor()
        await shoot('first-use')
        await mode.selectOption('selected_only')
        await page.getByLabel(copy.search, { exact: true }).filter({ visible: true }).first().fill('Browser automation')
        const choice = page.getByLabel(copy.chooseLoadMode.replace('{{name}}', 'Browser automation'), { exact: true }).filter({ visible: true }).first()
        await choice.selectOption('always')
        await page.getByRole('button', { name: copy.saveChanges, exact: true }).filter({ visible: true }).first().click()
        await page.getByRole('button', { name: copy.saveChanges, exact: true }).filter({ visible: true }).first().waitFor({ state: 'visible' })
        assert.equal(state.policy.mode, 'selected_only')
        assert.equal(state.policy.selections[0].loadMode, 'always')
        await page.reload()
        await mode.waitFor()
        assert.equal(await mode.inputValue(), 'selected_only')
        assert.equal(await choice.inputValue(), 'always')
        await shoot('returning')
        const row = page.locator('tbody tr').filter({ hasText: 'Browser automation' }).filter({ visible: true }).first()
        await row.click()
        await page.getByText('Use this skill for clear, useful findings.', { exact: false }).last().waitFor()
        await page.getByRole('button', { name: copy.back, exact: true }).filter({ visible: true }).first().waitFor()
        await page.getByRole('link', { name: /nessie-skills/ }).first().waitFor()
        await page.getByText(copy.licenseNotices, { exact: true }).click()
        await page.getByText('Permission is hereby granted.', { exact: false }).last().waitFor()
        await shoot('reader')
        await page.goBack()
        await mode.waitFor()
        assert.equal(await page.getByLabel(copy.search, { exact: true }).filter({ visible: true }).first().inputValue(), 'Browser automation')
        await page.getByLabel(copy.search, { exact: true }).filter({ visible: true }).first().fill('No matching skill')
        await page.getByText(copy.noMatches, { exact: true }).last().waitFor()
        await shoot('empty-search')
        await page.getByLabel(copy.search, { exact: true }).filter({ visible: true }).first().fill('')
        const defaultChoice = page.getByLabel(copy.chooseLoadMode.replace('{{name}}', 'Unslop'), { exact: true }).filter({ visible: true }).first()
        await defaultChoice.selectOption('excluded')
        await page.getByRole('button', { name: copy.saveChanges, exact: true }).filter({ visible: true }).first().click()
        assert(state.policy.selections.some(row => row.loadMode === 'excluded'))
        await defaultChoice.selectOption('inherit')
        await page.getByRole('button', { name: copy.saveChanges, exact: true }).filter({ visible: true }).first().click()
        assert(!state.policy.selections.some(row => row.loadMode === 'excluded'))
        await mode.selectOption('all_published')
        await page.getByRole('button', { name: shellCopy.navigation.parents.backAgents, exact: true })
          .filter({ visible: true }).first().click()
        const leave = page.getByRole('dialog', { name: agentCopy.save.leaveTitle, exact: true })
        await leave.getByRole('button', { name: agentCopy.save.stay, exact: true }).click()
        assert.equal(await mode.inputValue(), 'all_published')
        state.policy.revision++
        state.failNext = 409
        await page.getByRole('button', { name: copy.saveChanges, exact: true }).filter({ visible: true }).first().click()
        await page.getByText(copy.conflict, { exact: true }).last().waitFor()
        assert.equal(await mode.inputValue(), 'all_published')
        await shoot('conflict')
        await page.getByRole('button', { name: copy.reloadLatest, exact: true }).filter({ visible: true }).first().click()
        await page.getByText(copy.conflict, { exact: true }).last().waitFor({ state: 'hidden' })
        assert.equal(await mode.inputValue(), 'all_published')
        await page.getByRole('button', { name: copy.saveChanges, exact: true }).filter({ visible: true }).first().click()
        assert.equal(state.policy.mode, 'all_published')
        assert(state.policy.selections.some(row => row.skillId === state.skills[0].id && row.loadMode === 'always'))
        const inherited = state.skills.find(skill => skill.name === 'Unslop')
        inherited.publishedReleaseId = null
        await page.reload()
        await page.getByText(copy.unavailableSkill, { exact: true }).last().waitFor()
        await defaultChoice.selectOption('excluded')
        await page.getByRole('button', { name: copy.saveChanges, exact: true }).filter({ visible: true }).first().click()
        await shoot('unavailable-default')
        inherited.publishedReleaseId = state.skills[0].publishedReleaseId
        state.agent.systemManaged = true
        await page.reload()
        await mode.waitFor()
        assert.equal(await mode.isDisabled(), true)
        assert.equal(await page.getByRole('button', { name: copy.saveChanges, exact: true }).filter({ visible: true }).first().count(), 0)
        await shoot('built-in')
      } catch (error) {
        await page.screenshot({ path: resolve(output, `skills-failure-${locale}-${width}.png`), fullPage: true })
        console.log('Skill journey failure', locale, width, page.url(), errors, state.policy,
          state.calls.slice(-6), await page.locator('body').innerText())
        throw error
      } finally { await context.close() }
    }
  }
  console.log(`Agent Skills policy, defaults, reader, Back and translated views passed: ${output}`)
} finally { await browser.close(); await stopProcess(server) }
