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
const until = async (check, message) => {
  for (let tries = 0; tries < 100 && !check(); tries++) await new Promise(done => setTimeout(done, 100))
  assert.ok(check(), message)
}
try {
  await mkdir(output, { recursive: true })
  for (const locale of process.env.PLATFORM_SKILLS_LOCALES?.split(',') ?? ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const copy = JSON.parse(await readFile(resolve(`src/i18n/locales/${locale}/platformSkills.json`), 'utf8'))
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
      // One switch per skill, named for the agent and the skill; the second appears once the first is on.
      const agent = state.agent.name
      const use = skill => page.getByRole('switch', { exact: true,
        name: copy.canUseSkill.replace('{{name}}', agent).replace('{{skill}}', skill) }).filter({ visible: true }).first()
      const always = skill => page.getByRole('switch', { exact: true,
        name: copy.readAtStartSkill.replace('{{skill}}', skill) }).filter({ visible: true }).first()
      const press = async (control, checked) => {
        await control.click()
        await control.and(page.locator(`[aria-checked="${checked}"]`)).waitFor()
      }
      const selection = skillId => state.policy.selections.find(row => row.skillId === skillId)?.loadMode
      const search = () => page.getByLabel(copy.search, { exact: true }).filter({ visible: true }).first()
      try {
        await open('/admin/advanced/skills')
        await search().waitFor()
        await shoot('library')
        await open(`/admin/agents/${state.agent.id}?tab=skills`)
        const unslop = state.skills.find(skill => skill.name === 'Unslop'), browserSkill = state.skills[0]
        await use('Browser automation').waitFor()
        assert.equal(await page.getByRole('button', { name: /Save/ }).filter({ visible: true }).count(), 0, 'no Save')
        assert.equal(await page.getByText(/All published skills|Selected skills only/).count(), 0, 'no mode control')
        await shoot('first-use')
        // Nessie's default is a switch already on, marked as added by Nessie, and read at the start of every task.
        await search().fill('Unslop')
        await always('Unslop').waitFor()
        assert.equal(await use('Unslop').isChecked(), true)
        assert.equal(await always('Unslop').isChecked(), true)
        await page.getByText(copy.addedByNessie, { exact: true }).filter({ visible: true }).first().waitFor()
        await shoot('default')
        await search().fill('Browser automation')
        assert.equal(await use('Browser automation').isChecked(), true, 'all published skills start on')
        // Each press saves on its own; off is an exclusion while every skill is offered, and on again inherits.
        await press(use('Browser automation'), false)
        await until(() => selection(browserSkill.id) === 'excluded', 'switching a skill off saves it off')
        assert.equal(await always('Browser automation').count(), 0)
        await press(use('Browser automation'), true)
        await until(() => selection(browserSkill.id) === undefined, 'switching it back on saves no choice')
        await press(always('Browser automation'), true)
        await until(() => selection(browserSkill.id) === 'always', 'reading at the start saves at once')
        assert.equal(state.policy.mode, 'all_published')
        await page.reload()
        await always('Browser automation').waitFor()
        assert.equal(await always('Browser automation').isChecked(), true)
        await shoot('returning')
        const row = page.locator('tbody tr').filter({ hasText: 'Browser automation' }).filter({ visible: true }).first()
        await row.locator('td').first().locator('span').first().click()
        await page.getByText('Use this skill for clear, useful findings.', { exact: false }).last().waitFor()
        await page.getByRole('button', { name: copy.back, exact: true }).filter({ visible: true }).first().waitFor()
        await page.getByRole('link', { name: /nessie-skills/ }).first().waitFor()
        await page.getByText(copy.licenseNotices, { exact: true }).click()
        await page.getByText('Permission is hereby granted.', { exact: false }).last().waitFor()
        await shoot('reader')
        await page.goBack()
        await search().waitFor()
        assert.equal(await search().inputValue(), 'Browser automation')
        await search().fill('No matching skill')
        await page.getByText(copy.noMatches, { exact: true }).last().waitFor()
        await shoot('empty-search')
        await search().fill('Unslop')
        await press(use('Unslop'), false)
        await until(() => selection(unslop.id) === 'excluded', 'a default switched off is excluded')
        await press(use('Unslop'), true)
        await until(() => selection(unslop.id) === undefined, 'a default switched back on is the default again')
        assert.equal(await always('Unslop').isChecked(), true)
        // Someone else saved meanwhile: the press is refused, drawn back, and the next one lands on their version.
        state.policy.revision++
        state.failNext = 409
        await use('Unslop').click()
        await page.getByText(copy.agentConflict, { exact: true }).last().waitFor()
        await use('Unslop').and(page.locator('[aria-checked="true"]')).waitFor()
        await shoot('conflict')
        await press(use('Unslop'), false)
        await until(() => selection(unslop.id) === 'excluded', 'the press after a conflict saves')
        await page.getByText(copy.agentConflict, { exact: true }).last().waitFor({ state: 'hidden' })
        await press(use('Unslop'), true)
        await until(() => selection(unslop.id) === undefined, 'restored')
        // A withdrawn default stays listed so it can be switched off; until then no task can start.
        unslop.publishedReleaseId = null
        await page.reload()
        const withdrawn = page.getByTestId('agent-skill-withdrawn').filter({ visible: true }).first()
        await withdrawn.getByText(copy.unavailableSkill, { exact: true }).waitFor()
        await press(use('Unslop'), false)
        await until(() => selection(unslop.id) === 'excluded', 'a withdrawn default can be switched off')
        await shoot('unavailable-default')
        unslop.publishedReleaseId = browserSkill.publishedReleaseId
        state.agent.systemManaged = true
        await page.reload()
        await use('Unslop').waitFor()
        assert.equal(await use('Unslop').isDisabled(), true)
        await shoot('built-in')
        // An empty catalogue is different from a filter that matches nothing.
        state.skills = []
        state.agent.systemManaged = false
        await open(`/admin/agents/${state.agent.id}?tab=skills`)
        const empty = page.getByText(copy.noneAvailable, { exact: true })
        const clear = page.getByRole('button', { name: copy.clearSearch, exact: true })
        await empty.waitFor()
        assert.equal(await clear.count(), 0)
        await shoot('empty-catalogue')
        await search().fill('No matching skill')
        await page.getByText(copy.noMatches, { exact: true }).waitFor()
        await clear.click()
        await empty.waitFor()
        assert.equal(await search().inputValue(), '')
        await page.getByLabel(copy.category, { exact: true }).selectOption({ label: 'Authoring' })
        await page.getByText(copy.noMatches, { exact: true }).waitFor()
        await clear.click()
        await empty.waitFor()
        assert.equal(await clear.count(), 0)
      } catch (error) {
        await page.screenshot({ path: resolve(output, `skills-failure-${locale}-${width}.png`), fullPage: true })
        console.log('Skill journey failure', locale, width, page.url(), errors, state.policy,
          state.calls.slice(-6), await page.locator('body').innerText())
        throw error
      } finally { await context.close() }
    }
  }
  console.log(`Agent Skills switches, defaults, reader, Back and translated views passed: ${output}`)
} finally { await browser.close(); await stopProcess(server) }
