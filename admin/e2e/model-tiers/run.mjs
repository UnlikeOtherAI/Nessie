import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Simple model choices, in the real components over a stubbed API
 * (docs/plans/2026-09-28-simple-model-choices.md).
 *
 * What a settled screenshot alone cannot show, asserted here:
 * - the organisation's ladder is five levels, cheapest first, and a level
 *   whose model was switched off since says so on its own row, naming both;
 * - there is no Save: every change sends the whole ladder, a model at once
 *   and a name once it rests or is left, names trimmed, a blank name meaning
 *   the level's default; a ladder that would offer nothing is held, unsent,
 *   with the rule shown;
 * - a team that uses the organisation's choices sees them read-only, and
 *   choosing "Product's own" writes its own ladder, started from them; a team
 *   the organisation locked cannot edit and is told why;
 * - the agent picker offers the choices by name with the model in small type
 *   under each, leaves the switched-off one out, keeps a person's own plan,
 *   and keeps an agent's model that is not one of the choices;
 * - an agent's model is named by its choice where it is shown.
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

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(screenshots, { recursive: true })
  for (const viewport of [{ height: 900, name: 'desktop', width: 1280 }, { height: 844, name: 'phone', width: 390 }]) {
    const context = await browser.newContext({ viewport: { height: viewport.height, width: viewport.width } })
    // A cold Vite transforms the fixture's whole module graph on first load.
    context.setDefaultNavigationTimeout(120_000)
    const open = async (query) => {
      const page = await context.newPage()
      await page.goto(`${ADMIN_URL}/e2e/model-tiers/index.html?${query}`)
      return page
    }

    // The organisation's ladder.
    const org = await open('scenario=organisation')
    const section = org.getByTestId('model-tiers-organization')
    await section.getByRole('heading', { name: 'Simple choices' }).waitFor()
    const levels = section.locator('[data-testid^="choices-organisation-level-"]')
    assert.equal(await levels.count(), 5)
    assert.equal(await section.getByLabel('Name people see for level 3').inputValue(), 'Deep work')
    const withdrawnRow = section.getByTestId('choices-organisation-level-4')
    // The row names the model and the choice people lose, and says what to do.
    await withdrawnRow
      .getByText(/kimi-k2 is switched off or no longer offered here, so people are not shown Expert/)
      .waitFor()
    await withdrawnRow.getByText(/Choose another model or remove it/).waitFor()
    assert.equal(await org.getByRole('button', { name: 'Save' }).count(), 0, 'Simple choices save as they change')
    await shoot(org, `${viewport.name}-organisation`)

    if (viewport.name === 'desktop') {
      // Rename level 1 and move level 4 onto Gemini: each change sends the whole ladder.
      await section.getByLabel('Name people see for level 1').fill('  Everyday  ')
      await withdrawnRow.getByRole('combobox').click()
      const list = org.getByRole('listbox')
      await list.getByText('Gemini 3 Pro', { exact: true }).click()
      assert.equal(await withdrawnRow.getByText(/switched off or no longer offered here/).count(), 0)
      await section.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
      await shoot(org, `${viewport.name}-organisation-edited`)
      const writes = await org.evaluate(() => window.__modelTiersFixture.writes)
      // The resting name is merged into the model's write, or sent just before it.
      assert.ok(writes.length >= 1 && writes.length <= 2, `${writes.length} writes`)
      assert.deepEqual(writes.at(-1), {
        locked: false,
        scope: 'organization',
        value: {
          enabled: true,
          tiers: [
            { label: 'Everyday', level: 1, model: 'gpt-5-nano', provider: 'openai' },
            { label: null, level: 2, model: 'gpt-5-mini', provider: 'openai' },
            { label: 'Deep work', level: 3, model: 'claude-sonnet-5', provider: 'anthropic' },
            { label: null, level: 4, model: 'gemini-3-pro', provider: 'google' },
            { label: null, level: 5, model: 'claude-opus-5', provider: 'anthropic' },
          ],
        },
      })
    }
    await org.close()

    // Nothing set yet: showing only the choices waits for one model.
    const empty = await open('scenario=empty')
    const emptySection = empty.getByTestId('model-tiers-organization')
    await emptySection.getByRole('switch', { name: 'Show only these choices' }).click()
    await emptySection.getByText('Choose a model for at least one choice to show only these.').waitFor()
    assert.deepEqual(await empty.evaluate(() => window.__modelTiersFixture.writes), [],
      'a ladder that would offer nothing is held, not sent')
    await shoot(empty, `${viewport.name}-organisation-empty`)
    await empty.close()

    // A team using the organisation's choices: read-only, nothing to save.
    const team = await open('scenario=team')
    const teamSection = team.getByTestId('model-tiers-team')
    await teamSection.getByText('Product uses the organisation’s 4 choices. People choose only from these.').waitFor()
    assert.equal(await teamSection.getByLabel(/Name people see for level/).count(), 0)
    assert.equal(await team.getByRole('button', { name: 'Save' }).count(), 0, 'a read-only view offers no Save')
    await shoot(team, `${viewport.name}-team-inherits`)
    await teamSection.getByRole('radio', { name: 'Product’s own' }).click()
    assert.equal(await teamSection.getByLabel('Name people see for level 3').inputValue(), 'Deep work')
    // Choosing its own writes the team's own ladder, started from the organisation's.
    await team.waitForFunction(() => window.__modelTiersFixture.writes.some((write) => write.scope === 'team'
      && write.value?.tiers.some((tier) => tier.label === 'Deep work')))
    await shoot(team, `${viewport.name}-team-own`)
    await team.close()

    // A team the organisation locked.
    const locked = await open('scenario=locked')
    const lockedSection = locked.getByTestId('model-tiers-team')
    await lockedSection.getByText('The organisation has locked these choices for every team.').waitFor()
    assert.equal(await locked.getByRole('button', { name: 'Save' }).count(), 0, 'a locked view offers no Save')
    await shoot(locked, `${viewport.name}-team-locked`)
    await locked.close()

    // The agent picker, choices on.
    const picker = await open('scenario=picker')
    const field = picker.getByRole('combobox')
    assert.equal(await field.inputValue(), 'Standard')
    await picker.getByText('Runs on GPT-5 mini · OpenAI').waitFor()
    await shoot(picker, `${viewport.name}-picker-closed`)
    await field.click()
    const options = picker.getByRole('listbox').getByRole('option')
    const names = (await options.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
    // A person's own plan leads, as the picker has ordered it since plans
    // could fund shared agents; the choices follow, cheapest first.
    assert.ok(names[0]?.startsWith('GPT-5 (ChatGPT Plus)'), 'a linked plan still lists, first')
    assert.deepEqual(names.slice(1, 5), [
      'Basic GPT-5 nano · OpenAI',
      'Standard GPT-5 mini · OpenAI',
      'Deep work Claude Sonnet 5 · Anthropic',
      'Premium Claude Opus 5 · Anthropic',
    ])
    assert.ok(!names.some((name) => name.startsWith('Gemini') || name.startsWith('Kimi')), 'the catalogue is hidden')
    await shoot(picker, `${viewport.name}-picker-open`)
    await picker.getByRole('listbox').getByText('Premium', { exact: true }).click()
    assert.equal(await field.inputValue(), 'Premium')
    await picker.getByText('Runs on Claude Opus 5 · Anthropic').waitFor()
    await picker.close()

    const current = await open('scenario=picker&current=kimi')
    const currentField = current.getByRole('combobox')
    assert.equal(await currentField.inputValue(), 'Kimi K2 (kimi-k2)')
    await currentField.click()
    await current.getByRole('listbox').getByText('Current model', { exact: true }).waitFor()
    await shoot(current, `${viewport.name}-picker-current-model`)
    await current.close()

    // Where an agent's model is shown.
    const labels = await open('scenario=labels')
    const about = labels.getByTestId('about')
    await about.getByText('Standard', { exact: true }).waitFor()
    await about.getByText('Runs on GPT-5 mini · OpenAI').waitFor()
    await about.getByText('Kimi K2', { exact: true }).waitFor()
    await labels.getByTestId('drawer-chips').getByText('Premium', { exact: true }).waitFor()
    await labels.getByTestId('drawer-chips').getByText('anthropic / claude-opus-5').waitFor()
    await shoot(labels, `${viewport.name}-labels`)
    await labels.close()

    await context.close()
  }
  console.log(`Simple model choices proofs passed:\n${shots.join('\n')}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
