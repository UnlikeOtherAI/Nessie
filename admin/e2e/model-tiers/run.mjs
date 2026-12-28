import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkProfileRecovery } from './profiles.mjs'

/**
 * Model levels, places, who can choose a level and Thinking, in the real
 * components over a stubbed API (docs/standards/inference-model-availability.md).
 *
 * What a settled screenshot alone cannot show, asserted here:
 * - the plan has six levels per place, lowest first; Standard and Deep
 *   thinking each send the whole plan, and Deep stays above Standard;
 * - a place's model list holds only the services that promise its region,
 *   and Anywhere takes every one;
 * - the wired Admin › AI models sends exactly the contract's bodies: a place
 *   for the organisation or the team (null to follow), the switch, and one
 *   level's access; a member's read is refused and they are shown the offers;
 * - the agent's model field lists an admin-only level disabled with the
 *   reason, keeps a level its editor could not choose, says where a level is
 *   processed in a region, and offers Thinking with what this level lacks;
 * - an agent's level and its Thinking are named where it is shown.
 *
 * At 1280 and 390 px. Pure fixture: no API, no database.
 */

const screenshots = resolve(process.env.NESSIE_MODEL_TIERS_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots'), 'model-tiers')
const shots = []
const shoot = async (target, name) => {
  // A selection pill or a popover is still sliding in for a moment after it is drawn.
  await (target.waitForTimeout ? target : target.page()).waitForTimeout(400)
  const path = resolve(screenshots, `${name}.png`)
  await target.screenshot({ path, ...(target.url ? { fullPage: true } : {}) })
  shots.push(path)
}
const writesOf = (page) => page.evaluate(() => window.__modelTiersFixture.writes)
const countWrites = (page, count) => page.waitForFunction(
  (expected) => window.__modelTiersFixture.writes.length === expected, count)
const modelField = (row) => row.locator('input[role="combobox"]')
const TEAM_ID = '70000000-0000-4000-8000-000000000001'

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  for (const viewport of [{ height: 900, name: 'desktop', width: 1280 }, { height: 844, name: 'phone', width: 390 }]) {
    const context = await browser.newContext({ locale: 'en-GB', viewport: { height: viewport.height, width: viewport.width } })
    context.setDefaultNavigationTimeout(120_000)
    const errors = []
    const open = async (query) => {
      const page = await context.newPage()
      page.on('pageerror', (error) => errors.push(`${query}: ${error}`))
      await page.goto(`${ADMIN_URL}/e2e/model-tiers/index.html?${query}`)
      return page
    }

    // The plan: European Union only, with Standard and Deep thinking.
    const plan = await open('scenario=plan&tab=eu')
    const section = plan.getByTestId('tier-plan-eu')
    await section.waitFor({ timeout: 60_000 })
    assert.deepEqual(
      await section.locator('[data-testid^="tier-plan-eu-tier-"]').evaluateAll((rows) =>
        rows.map((row) => row.dataset.testid.replace('tier-plan-eu-tier-', ''))),
      ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    )
    assert.equal(await plan.getByRole('button', { name: /^Save/ }).count(), 0, 'the plan saves as it changes')
    await shoot(plan, `${viewport.name}-plan-eu`)

    // Europe's list holds only services that promise the European Union.
    const high = section.getByTestId('tier-plan-eu-tier-high')
    await modelField(high).click()
    const list = plan.getByRole('listbox')
    await list.getByText('Claude Opus 5.5', { exact: false }).first().waitFor()
    assert.equal(await list.getByText('Phi-5', { exact: false }).count(), 0, 'no model whose region is unknown')
    assert.equal(await list.getByText('Claude Fable 5.2', { exact: false }).count(), 0, 'no model only served elsewhere')
    await list.getByText('Claude Opus 5.5', { exact: false }).first().click()
    await plan.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
    let writes = await writesOf(plan)
    assert.equal(writes.length, 1, 'one write for one choice')
    assert.deepEqual(writes[0].body.value.ladders.eu.find((entry) => entry.tier === 'high'),
      { deepEffort: 'xhigh', effort: 'high', model: 'claude-opus-5-5', provider: 'bedrock-eu', tier: 'high' })
    assert.equal(writes[0].body.value.ladders.global.length, 6, 'and every other place with it')

    // Standard moved to Deep's value moves Deep above it; Deep can be taken away.
    await high.getByLabel('Standard thinking for High').selectOption('xhigh')
    await countWrites(plan, 2)
    await high.getByLabel('Deep thinking for High').selectOption('')
    await countWrites(plan, 3)
    writes = await writesOf(plan)
    assert.deepEqual(writes[1].body.value.ladders.eu.find((entry) => entry.tier === 'high'),
      { deepEffort: 'max', effort: 'xhigh', model: 'claude-opus-5-5', provider: 'bedrock-eu', tier: 'high' })
    assert.equal(writes[2].body.value.ladders.eu.find((entry) => entry.tier === 'high').deepEffort, undefined)
    await shoot(plan, `${viewport.name}-plan-edited`)
    await plan.close()

    // Anywhere takes every host, the unplaced one included.
    const anywhere = await open('scenario=plan&tab=global')
    const global = anywhere.getByTestId('tier-plan-global')
    await modelField(global.getByTestId('tier-plan-global-tier-ultra')).click()
    await anywhere.getByRole('listbox').getByText('Phi-5', { exact: false }).first().waitFor()
    await anywhere.keyboard.press('Escape')

    // Each provider offers the same display name and model id. The option
    // itself must be unambiguous when moving past the provider headings.
    const low = global.getByRole('combobox', { name: 'Choose a model · Low', exact: true })
    await low.click()
    await low.fill('Terra')
    assert.equal(await low.inputValue(), 'Terra', 'a shorter replacement searches immediately')
    const choicesByProvider = anywhere.getByRole('listbox')
    await choicesByProvider.getByRole('option', { name: /GPT-6.1 Terra/ }).first().waitFor()
    assert.equal(await choicesByProvider.getByRole('option', { name: /Claude Haiku/ }).count(), 0)
    await low.press('Escape')
    assert.equal(await low.inputValue(), 'Claude Haiku 5.5', 'closing the search keeps the selected model')
    assert.deepEqual(await writesOf(anywhere), [])
    await low.fill('Claude')
    assert.equal(await low.inputValue(), 'Claude', 'replacing the name with its prefix is a search too')
    const haiku = (provider) => choicesByProvider.getByRole('option', {
      name: `Claude Haiku 5.5 · ${provider} · claude-haiku-5-5`, exact: true,
    })
    for (const provider of ['Anthropic', 'Anthropic (United States)', 'Amazon Bedrock']) {
      await haiku(provider).waitFor()
    }
    await haiku('Amazon Bedrock').click()
    await countWrites(anywhere, 1)
    const chosen = (await writesOf(anywhere))[0].body.value.ladders.global.find((entry) => entry.tier === 'low')
    assert.equal(chosen.model, 'claude-haiku-5-5')
    assert.equal(chosen.provider, 'bedrock-eu')
    const description = await low.getAttribute('aria-describedby')
    assert.ok(description)
    assert.match(await anywhere.locator(`#${description}`).innerText(), /Amazon Bedrock/)
    await anywhere.close()

    // The model id is not unique. Both disclosure states and the separate
    // Test action identify the provider even when its column folds on a phone.
    const catalogue = await open('scenario=plan&tab=models')
    const models = catalogue.getByRole('table', { name: 'Models', exact: true })
    const action = (name) => models.getByRole('button', { name, exact: true })
    const providers = [['Anthropic', 'anthropic'], ['Anthropic (United States)', 'anthropic-us'],
      ['Amazon Bedrock', 'bedrock-eu']]
    for (const [provider, id] of providers) {
      const target = `claude-haiku-5-5 · ${provider}`
      await action(`Test · ${target}`).waitFor()
      await action(`Show prices and details for ${target}`).click()
      const hide = action(`Hide prices and details for ${target}`)
      assert.equal(await hide.getAttribute('aria-expanded'), 'true')
      const details = await hide.getAttribute('aria-controls')
      assert.ok(details)
      await catalogue.locator(`[id="${details}"]`).getByText(id, { exact: true }).waitFor()
    }
    for (const [provider] of providers) {
      await action(`Hide prices and details for claude-haiku-5-5 · ${provider}`).click()
    }
    assert.deepEqual(await writesOf(catalogue), [])
    await catalogue.close()

    // Admin › AI models, wired: a place for the organisation, asked first, then sent.
    const org = await open('scenario=residency')
    const choices = org.getByTestId('models-residency')
    await choices.waitFor({ timeout: 60_000 })
    assert.deepEqual(await choices.getByRole('radio').evaluateAll((radios) => radios.map((radio) => radio.value)),
      ['global', 'us', 'eu'])
    await org.getByTestId('models-residency-not-chosen').waitFor()
    await shoot(org, `${viewport.name}-residency-organisation`)
    // The radio covers its whole card, including the text and price tag.
    const us = choices.getByRole('radio', { name: /^United States only\b/ })
    assert.equal(await us.isEnabled(), true)
    await us.click()
    await org.getByRole('dialog').getByRole('button', { exact: true, name: 'Cancel' }).click()
    assert.deepEqual(await writesOf(org), [], 'Cancel sends nothing')
    assert.equal(await choices.getByRole('radio', { name: /^Anywhere\b/ }).isChecked(), true)
    await us.click()
    await org.getByRole('dialog').getByRole('button', { exact: true, name: 'Use United States only' }).click()
    await org.getByText('United States only now applies. Each agent changes on its next run.').waitFor()
    assert.equal(await us.isChecked(), true)
    // The switch, and one level's access, each through their own route.
    await org.getByRole('switch', { name: 'Require these settings for every team' }).click()
    await org.getByTestId('models-team-residency-required').waitFor()
    assert.equal(await org.getByTestId('models-team-residency').count(), 0)
    await org.getByRole('switch', { name: 'Require these settings for every team' }).click()
    await org.getByTestId('models-team-residency').waitFor()
    await org.getByLabel('Who can choose Max in the organisation').selectOption('admins')
    await org.getByText('Max: Admins only.', { exact: true }).waitFor()
    await org.getByLabel('Who can choose Low in Studio').selectOption('admins')
    await countWrites(org, 5)
    assert.deepEqual(await writesOf(org), [
      { body: { scope: 'organization', value: 'us' }, path: '/api/v1/inference/residency' },
      { body: { required: true }, path: '/api/v1/inference/residency/required' },
      { body: { required: false }, path: '/api/v1/inference/residency/required' },
      { body: { access: 'admins', scope: 'organization', tier: 'max' }, path: '/api/v1/inference/level-access' },
      { body: { access: 'admins', scope: 'team', teamId: TEAM_ID, tier: 'low' }, path: '/api/v1/inference/level-access' },
    ])
    await org.getByText('Low in Studio: Admins only.').waitFor()
    await shoot(org, `${viewport.name}-residency-organisation-us`)
    await org.close()

    // The team's own place, and back to following the organisation.
    const team = await open('scenario=residency&org=us&viewer=teamAdmin&without=global')
    const teamChoices = team.getByTestId('models-team-residency')
    await teamChoices.waitFor({ timeout: 60_000 })
    assert.equal(await team.getByTestId('models-residency').count(), 0)
    assert.equal(await team.getByLabel(/Who can choose .* in the organisation/).count(), 0)
    assert.equal(await team.getByRole('switch').count(), 0)
    assert.equal(await teamChoices.getByRole('radio', { name: /^Anywhere\b/ }).isDisabled(), true)
    await teamChoices.getByRole('radio', { name: /^European Union only\b/ }).click()
    await team.getByRole('dialog').getByRole('button', { exact: true, name: 'Use European Union only' }).click()
    await teamChoices.getByRole('radio', { checked: true, name: /^European Union only\b/ }).waitFor()
    await teamChoices.getByRole('radio', { name: /^Follow the organisation \(United States only\)/ }).click()
    await team.getByRole('dialog').getByRole('button', { exact: true, name: 'Follow the organisation' }).click()
    await teamChoices.getByRole('radio', { checked: true, name: /^Follow the organisation\b/ }).waitFor()
    assert.deepEqual((await writesOf(team)).map((write) => write.body), [
      { scope: 'team', teamId: TEAM_ID, value: 'eu' },
      { scope: 'team', teamId: TEAM_ID, value: null },
    ])
    await team.close()

    const locked = await open('scenario=residency&org=us&viewer=teamAdmin&required=1')
    await locked.getByTestId('models-team-residency-required').waitFor({ timeout: 60_000 })
    assert.equal(await locked.getByRole('radio').count(), 0)
    assert.equal(await locked.getByRole('switch').count(), 0)
    assert.equal(await locked.getByLabel(/Who can choose/).count(), 0)
    assert.deepEqual(await writesOf(locked), [])
    await locked.close()

    // A member's read is refused: they are shown what their team is offered, and whom to ask.
    const member = await open('scenario=residency&org=eu&viewer=reader&access=ultra:admins')
    await member.getByTestId('administrator-contact').getByText('Ask Olivia Owner.', { exact: false })
      .waitFor({ timeout: 60_000 })
    await member.getByTestId('models-residency-in-force')
      .getByText('Studio runs in European Union only.', { exact: false }).waitFor()
    await member.getByTestId('models-level-ultra').getByText('Only admins can choose this level.').waitFor()
    assert.equal(await member.getByRole('radio').count(), 0)
    assert.equal(await member.getByRole('switch').count(), 0)
    assert.equal(await member.getByLabel(/Who can choose/).count(), 0)
    assert.deepEqual(await writesOf(member), [])
    await shoot(member, `${viewport.name}-residency-reader`)
    await member.close()

    // Only the failed query is retried. A member still has read-only access after the 403.
    for (const [viewer, readError] of [['teamAdmin', 'residency'], ['reader', 'levels']]) {
      const page = await open(`scenario=residency&org=eu&viewer=${viewer}&readError=${readError}&holdRetry=1`)
      const retry = page.getByRole('alert').getByRole('button', { name: 'Retry' })
      await retry.waitFor({ timeout: 60_000 })
      assert.equal(await page.getByRole('radio').count(), 0)
      await retry.click()
      await page.waitForFunction(() => window.__modelTiersFixture.releaseRetry !== null)
      await retry.waitFor({ state: 'detached' })
      assert.equal(await page.getByTestId('models-level-ultra').count(), 0)
      await page.evaluate(() => window.__modelTiersFixture.releaseRetry())
      await page.getByTestId('models-level-ultra').waitFor()
      assert.equal(await retry.count(), 0)
      const reads = await page.evaluate(() => window.__modelTiersFixture.modelReads)
      if (viewer === 'reader') {
        assert.deepEqual(reads, { residency: 1, levels: 2 })
        await page.getByTestId('models-residency-in-force').getByText(/Studio runs in European Union only/).waitFor()
        assert.equal(await page.getByRole('radio').count(), 0)
        assert.equal(await page.getByLabel(/Who can choose/).count(), 0)
      } else {
        assert.deepEqual(reads, { residency: 2, levels: 0 })
        await page.getByTestId('models-team-residency').waitFor()
        assert.equal(await page.getByTestId('models-residency').count(), 0)
      }
      assert.deepEqual(await writesOf(page), [])
      await page.close()
    }

    // A successful save followed by a failed refresh cannot leave the old region selected.
    const refresh = await open('scenario=residency&readError=refresh')
    const region = refresh.getByTestId('models-residency')
    await region.waitFor({ timeout: 60_000 })
    const unitedStates = region.getByRole('radio', { name: /^United States only\b/ })
    await unitedStates.click()
    await refresh.getByRole('dialog').getByRole('button', { name: 'Use United States only', exact: true }).click()
    const recover = refresh.getByRole('alert').getByRole('button', { name: 'Retry' })
    await recover.waitFor()
    assert.equal(await region.count(), 0)
    await recover.click()
    await unitedStates.waitFor()
    assert.equal(await unitedStates.isChecked(), true)
    assert.deepEqual(await writesOf(refresh), [
      { body: { scope: 'organization', value: 'us' }, path: '/api/v1/inference/residency' },
    ])
    await refresh.close()

    await checkProfileRecovery(open, viewport.name, writesOf)

    // The agent's model field: an admin-only level is listed, disabled, with the reason.
    const picker = await open('scenario=picker&org=eu&access=ultra:admins')
    const field = picker.getByTestId('picker').getByRole('combobox')
    await field.waitFor({ timeout: 60_000 })
    assert.equal(await field.inputValue(), 'Medium', 'a new agent starts on Medium')
    await picker.getByText('Runs on Claude Haiku 5.5 · Amazon Bedrock. Processed in the European Union.', { exact: true }).waitFor()
    await field.click()
    const options = picker.getByRole('listbox')
    const ultra = options.getByRole('option').filter({ hasText: 'Ultra' })
    await ultra.getByText('Only admins can choose Ultra.').waitFor()
    assert.equal(await ultra.getAttribute('aria-disabled'), 'true')
    await shoot(picker, `${viewport.name}-picker-open`)
    await ultra.click({ force: true })
    assert.equal(await field.inputValue(), 'Medium', 'a disabled level cannot be chosen')
    await options.getByRole('option').filter({ hasText: 'High' }).first().click()
    // Thinking: Quick, Standard, Deep, and what each says.
    const thinking = picker.getByTestId('agent-thinking')
    await thinking.getByText('The amount of thinking High is set up for.', { exact: false }).waitFor()
    await thinking.getByRole('radio', { name: 'Deep' }).click()
    await thinking.getByText('a run usually uses 10–30% more credits', { exact: false }).waitFor()
    await shoot(picker, `${viewport.name}-picker-thinking`)
    await picker.close()

    // Deep is not offered on Europe's Ultra; Medium's Deep runs at the top and says how long it can take.
    const deep = await open('scenario=picker&org=eu&admin=1&current=ultra')
    const deepThinking = deep.getByTestId('agent-thinking')
    await deepThinking.getByText('Deep is not offered on Ultra.', { exact: false }).waitFor({ timeout: 60_000 })
    assert.equal(await deepThinking.getByRole('radio', { name: 'Deep' }).isDisabled(), true)
    await deep.close()
    const long = await open('scenario=picker&org=eu&thinking=deep')
    await long.getByTestId('agent-thinking').getByText('A long task can take 30 minutes or more.', { exact: false })
      .waitFor({ timeout: 60_000 })
    await long.close()

    // A level the editor may not choose is kept, and one set to No one runs on the nearest level.
    const kept = await open('scenario=picker&access=max:admins&current=max')
    await kept.getByTestId('agent-level-kept')
      .getByText('Only admins can choose Max. This agent keeps it until you choose another level.').waitFor({ timeout: 60_000 })
    await shoot(kept, `${viewport.name}-picker-kept`)
    await kept.close()
    const gone = await open('scenario=picker&access=ultra:no_one&current=ultra')
    await gone.getByTestId('agent-level-kept')
      .getByText('Ultra is no longer offered, so this agent runs on Max.').waitFor({ timeout: 60_000 })
    await gone.close()

    // Where an agent's model is shown, with its Thinking.
    const labels = await open('scenario=labels')
    await labels.getByTestId('about').getByText('Medium · Quick thinking', { exact: true }).waitFor({ timeout: 60_000 })
    await labels.getByTestId('drawer-chips').getByText('High · Deep thinking', { exact: true }).waitFor()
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
