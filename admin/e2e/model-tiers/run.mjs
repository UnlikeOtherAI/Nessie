import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Model levels and where models run, in the real components over a stubbed
 * API (docs/standards/inference-model-availability.md).
 *
 * What a settled screenshot alone cannot show, asserted here:
 * - the plan has six levels per place, lowest first; a level whose model the
 *   list no longer has says so on its own row, naming both;
 * - there is no Save: a model, an effort or a removal sends the whole plan at
 *   once, a number once it is left, and a number that is not one is held,
 *   unsent, with its rule shown;
 * - a place's model list holds only models hosted where it allows, and a
 *   model whose region is unknown fits only Anywhere;
 * - where models run is asked for before it is changed, Cancel sends
 *   nothing, and the levels shown follow the choice; on the same page the
 *   team the person works in is offered its organisation's place and the
 *   narrower ones, and nothing when the organisation fixed its choice;
 *   somebody who does not choose is shown no control, only whom to ask;
 * - the agent picker lists a person's own plan and the levels by name, with
 *   the model in small type under each;
 * - an agent's level is named where it is shown.
 *
 * At 1280 and 390 px. Pure fixture: no API, no database.
 */

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/model-tiers')
const shots = []
const shoot = async (target, name) => {
  const path = resolve(screenshots, `${name}.png`)
  await target.screenshot({ path, ...(target.url ? { fullPage: true } : {}) })
  shots.push(path)
}
const writesOf = (page) => page.evaluate(() => window.__modelTiersFixture.writes)
// A level's row holds two comboboxes: the model field, and the effort select.
const modelField = (row) => row.locator('input[role="combobox"]')
const TEAM_ID = '70000000-0000-4000-8000-000000000001'

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  for (const viewport of [{ height: 900, name: 'desktop', width: 1280 }, { height: 844, name: 'phone', width: 390 }]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: viewport.height, width: viewport.width } })
    // A cold Vite transforms the fixture's whole module graph on first load.
    context.setDefaultNavigationTimeout(120_000)
    const errors = []
    const open = async (query) => {
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(`${query}: ${error}`))
      await page.goto(`${ADMIN_URL}/e2e/model-tiers/index.html?${query}`)
      return page
    }

    // The plan: Europe only, on Nessie's starting models.
    const plan = await open('scenario=plan&tab=eu')
    const section = plan.getByTestId('tier-plan-eu')
    await section.waitFor({ timeout: 60_000 })
    assert.equal(await section.locator('[data-testid^="tier-plan-eu-tier-"]').count(), 6, 'six levels')
    assert.deepEqual(
      await section.locator('[data-testid^="tier-plan-eu-tier-"]').evaluateAll((rows) =>
        rows.map((row) => row.dataset.testid.replace('tier-plan-eu-tier-', ''))),
      ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    )
    assert.equal(await plan.getByRole('button', { name: /^Save/ }).count(), 0, 'the plan saves as it changes')
    await shoot(plan, `${viewport.name}-plan-eu`)

    // Europe's list holds only European hosts.
    const high = section.getByTestId('tier-plan-eu-tier-high')
    await modelField(high).click()
    const list = plan.getByRole('listbox')
    await list.getByText('Mistral Large 4', { exact: false }).first().waitFor()
    assert.equal(await list.getByText('GPT-5', { exact: false }).count(), 0, 'no model hosted in the United States')
    assert.equal(await list.getByText('DeepSeek', { exact: false }).count(), 0, 'no model hosted in China')
    assert.equal(await list.getByText('Phi-5', { exact: false }).count(), 0, 'no model whose region is unknown')
    // Choosing a model sends the whole plan at once.
    await list.getByText('Codestral', { exact: false }).first().click()
    await plan.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    let writes = await writesOf(plan)
    assert.equal(writes.length, 1, 'one write for one choice')
    assert.equal(writes[0].path, '/api/inference/tier-plan')
    assert.deepEqual(writes[0].body.value.ladders.eu.find((entry) => entry.tier === 'high'),
      { effort: 'high', model: 'codestral-2508', provider: 'mistral', tier: 'high' })
    assert.equal(writes[0].body.value.ladders.eu.length, 6, 'the whole ladder is sent')
    assert.equal(writes[0].body.value.ladders.global.length, 5, 'and every other place with it')

    // An effort is one write; so is taking a level off.
    await high.getByLabel('Effort for High').selectOption('none')
    await plan.waitForFunction(() => window.__modelTiersFixture.writes.length === 2)
    await section.getByRole('button', { name: 'Stop offering Ultra' }).click()
    await plan.waitForFunction(() => window.__modelTiersFixture.writes.length === 3)
    writes = await writesOf(plan)
    assert.equal(writes[1].body.value.ladders.eu.find((entry) => entry.tier === 'high').effort, 'none')
    assert.deepEqual(writes[2].body.value.ladders.eu.map((entry) => entry.tier), ['low', 'medium', 'high', 'xhigh', 'max'])
    await section.getByTestId('tier-plan-eu-tier-ultra').getByText('Not offered', { exact: true }).waitFor()

    // A number is sent when it is left; one that is not a number is held with its rule.
    const reference = plan.getByLabel('Show what this many credits buy')
    await reference.fill('5000')
    await reference.blur()
    await plan.waitForFunction(() => window.__modelTiersFixture.writes.length === 4)
    assert.equal((await writesOf(plan))[3].body.value.referenceCredits, 5000)
    await reference.fill('12')
    await reference.blur()
    await plan.getByText('Enter a whole number of credits between 100 and 10,000,000.').waitFor()
    await plan.waitForTimeout(600)
    assert.equal((await writesOf(plan)).length, 4, 'a number that is not one is never sent')
    await shoot(plan, `${viewport.name}-plan-edited`)
    await plan.close()

    // Anywhere takes every host, the unplaced one included.
    const anywhere = await open('scenario=plan&tab=global')
    const global = anywhere.getByTestId('tier-plan-global')
    await modelField(global.getByTestId('tier-plan-global-tier-ultra')).click()
    await anywhere.getByRole('listbox').getByText('Phi-5', { exact: false }).first().waitFor()
    await anywhere.close()

    // A saved model the list no longer has says so on its own row.
    const withdrawn = await open('scenario=plan&tab=eu_us&state=withdrawn')
    const row = withdrawn.getByTestId('tier-plan-eu_us-tier-xhigh')
    await row.getByText(/gpt-5 is no longer in the model list, so people are not offered Extra high/).waitFor()
    await row.getByText(/Choose another model or remove it/).waitFor()
    assert.equal(await row.getByText('The estimate appears once this is saved.').count(), 0,
      'a saved model that was withdrawn is not waiting for a save')
    await shoot(withdrawn, `${viewport.name}-plan-withdrawn`)
    await withdrawn.close()

    // Every model, and the levels each one answers for.
    const models = await open('scenario=plan&tab=models')
    await models.getByRole('table', { exact: true, name: 'Models' }).waitFor()
    // The line is drawn twice, once for each table width; only one is on screen.
    await models.locator('li:visible').filter({ hasText: 'Europe only · Extra high' }).first().waitFor()
    assert.equal(await models.getByRole('switch').count(), 0, 'no model is switched on or off')
    await shoot(models, `${viewport.name}-plan-models`)
    await models.close()

    // Where the organisation's models run: asked for first, then sent.
    const org = await open('scenario=residency')
    const choices = org.getByTestId('models-residency')
    await choices.waitFor({ timeout: 60_000 })
    assert.deepEqual(await choices.getByRole('radio').evaluateAll((radios) => radios.map((radio) => radio.value)),
      ['eu', 'eu_us', 'global'])
    assert.equal(await choices.getByRole('radio', { checked: true }).getAttribute('value'), 'global',
      'an organisation that chose nothing may use any host')
    await org.getByTestId('models-level-low').getByText('Runs on DeepSeek V4 Flash · DeepSeek').waitFor()
    // A level this place has no model for is said, and an untouched organisation is told what applies.
    await org.getByTestId('models-level-ultra').getByText('Not offered here.', { exact: true }).waitFor()
    await org.getByTestId('models-residency-not-chosen')
      .getByText('Nothing has been chosen yet, so Anywhere applies.', { exact: true }).waitFor()
    await shoot(org, `${viewport.name}-residency-organisation`)

    await choices.getByText('Europe only', { exact: true }).click()
    const dialog = org.getByRole('dialog')
    await dialog.getByText('Use Europe only?', { exact: true }).waitFor()
    await shoot(org, `${viewport.name}-residency-confirm`)
    await dialog.getByRole('button', { exact: true, name: 'Cancel' }).click()
    assert.deepEqual(await writesOf(org), [], 'Cancel sends nothing')
    await choices.getByText('Europe only', { exact: true }).click()
    await org.getByRole('dialog').getByRole('button', { exact: true, name: 'Change' }).click()
    await org.getByText('Where models run saved.', { exact: true }).waitFor()
    assert.deepEqual(await writesOf(org), [{
      body: { locked: false, scope: 'organization', value: 'eu' },
      path: '/api/inference/residency',
    }])
    // The levels follow the choice.
    await org.getByTestId('models-level-low').getByText('Runs on Ministral 3 8B · Mistral').waitFor()
    await org.getByRole('switch', { name: 'Lock where models run for every team' }).click()
    await org.waitForFunction(() => window.__modelTiersFixture.writes.length === 2)
    assert.deepEqual((await writesOf(org))[1].body, { locked: true, scope: 'organization', value: 'eu' })
    await shoot(org, `${viewport.name}-residency-organisation-eu`)
    await org.close()

    // The team the person is working in, on the same page: its organisation's place, or somewhere narrower.
    const team = await open('scenario=residency&org=eu_us')
    const teamChoices = team.getByTestId('models-team-residency')
    await teamChoices.waitFor({ timeout: 60_000 })
    assert.equal(await team.getByRole('combobox').count(), 0, 'nothing on the page chooses whose models to show')
    assert.deepEqual(await teamChoices.getByRole('radio').evaluateAll((radios) => radios.map((radio) => radio.value)),
      ['inherit', 'eu'], 'nothing wider than the organisation is offered')
    await teamChoices.getByText('Same as the organisation (Europe and United States)', { exact: true }).waitFor()
    await shoot(team, `${viewport.name}-residency-team`)
    await teamChoices.getByText('Europe only', { exact: true }).click()
    await team.getByRole('dialog').getByRole('button', { exact: true, name: 'Change' }).click()
    await team.waitForFunction(() => window.__modelTiersFixture.writes.length === 1)
    assert.deepEqual((await writesOf(team))[0].body, { scope: 'team', teamId: TEAM_ID, value: 'eu' })
    // The levels shown are the team's: they follow its narrower choice.
    await team.getByTestId('models-level-low').getByText('Runs on Ministral 3 8B · Mistral').waitFor()
    // Back to the organisation's is the team's own choice cleared.
    await teamChoices.getByText('Same as the organisation (Europe and United States)', { exact: true }).click()
    await team.getByRole('dialog').getByRole('button', { exact: true, name: 'Change' }).click()
    await team.waitForFunction(() => window.__modelTiersFixture.writes.length === 2)
    assert.deepEqual((await writesOf(team))[1].body, { scope: 'team', teamId: TEAM_ID, value: null })
    await team.close()

    // Fixed for every team: the organisation's choice stays, and the team has none to make.
    const fixed = await open('scenario=residency&org=eu_us&orglock=1')
    await fixed.getByTestId('models-residency').waitFor({ timeout: 60_000 })
    await fixed.getByTestId('models-level-low').waitFor()
    assert.equal(await fixed.getByTestId('models-team-residency').count(), 0, 'a fixed choice offers the team nothing')
    await shoot(fixed, `${viewport.name}-residency-team-fixed`)
    await fixed.close()

    // Somebody who does not choose reads what applies to their team, and whom to ask.
    const member = await open('scenario=residency&org=eu_us&viewer=reader')
    await member.getByTestId('administrator-contact').getByText('Ask Olivia Owner.', { exact: false })
      .waitFor({ timeout: 60_000 })
    await member.getByTestId('models-residency-in-force')
      .getByText('Product uses Europe and United States.', { exact: false }).waitFor()
    assert.equal(await member.getByRole('radio').count(), 0, 'a reader chooses nothing')
    assert.equal(await member.getByRole('switch').count(), 0, 'a reader switches nothing')
    assert.deepEqual(await writesOf(member), [])
    await shoot(member, `${viewport.name}-residency-reader`)
    await member.close()

    // The agent picker: a person's own plan, then the levels by name.
    const picker = await open('scenario=picker')
    const field = picker.getByTestId('picker').getByRole('combobox')
    await field.waitFor({ timeout: 60_000 })
    assert.equal(await field.inputValue(), 'Medium')
    await picker.getByText('Runs on DeepSeek V4 Flash · DeepSeek', { exact: true }).waitFor()
    await field.click()
    const options = picker.getByRole('listbox')
    await options.getByText('Your AI plans', { exact: true }).waitFor()
    assert.deepEqual(
      await options.getByRole('option').evaluateAll((rows) => rows.map((entry) => entry.firstElementChild.textContent.trim())),
      ['GPT-5 (ChatGPT Plus)', 'Low', 'Medium', 'High', 'Extra high', 'Max'],
      'a person\'s own plan leads, then the levels the team is offered, lowest first',
    )
    await shoot(picker, `${viewport.name}-picker-open`)
    await options.getByText('High', { exact: true }).click()
    assert.equal(await field.inputValue(), 'High')
    await picker.getByText('Runs on DeepSeek V4 · DeepSeek', { exact: true }).waitFor()
    await picker.close()

    // Where an agent's model is shown.
    const labels = await open('scenario=labels')
    const about = labels.getByTestId('about')
    await about.getByText('Medium', { exact: true }).waitFor({ timeout: 60_000 })
    await about.getByText('Runs on DeepSeek V4 Flash · DeepSeek').waitFor()
    await about.getByText('GPT-5 (ChatGPT Plus)', { exact: true }).waitFor()
    await labels.getByTestId('drawer-chips').getByText('Max', { exact: true }).waitFor()
    await labels.getByTestId('drawer-chips').getByText('Claude Opus 5.5 · Anthropic').waitFor()
    await shoot(labels, `${viewport.name}-labels`)
    await labels.close()

    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Model levels proofs passed:\n${shots.join('\n')}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
