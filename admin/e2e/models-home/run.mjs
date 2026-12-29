import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Admin › AI models, Super users › Models and levels and Model
 * profiles over mock data, in every state a person can be in, at 1280 and
 * 390 px, light and dark. A design-approval suite: it asserts that each
 * screen rendered without a page error and that its headline is on screen,
 * plus what a picture cannot show — the help rail's button appears exactly
 * when the rail is closed; the three places are cards in one order with
 * their price tags; every change that moves agents asks first and Cancel
 * changes nothing; the switch asks only when it moves somebody; a team may
 * only make a level stricter; the last open level cannot be closed; and a
 * member or a team's own admin is shown only what they may change.
 */
const output = resolve(process.env.NESSIE_MODELS_HOME_ARTIFACTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots'), 'models-home')
const SCREENS = [
  // Admin › AI models: the organisation's place, the switch, the working team's place and the levels.
  { headline: 'Nobody has chosen yet, so Anywhere applies.', name: 'home-first', query: '' },
  { headline: 'Follow the organisation (United States only)', name: 'home-us', query: 'org=us' },
  { headline: 'Where models run for Studio', name: 'home-team-own', query: 'org=us&own=eu' },
  { headline: 'The organisation requires this place for every team.', name: 'home-required', query: 'org=eu&required=1' },
  { headline: 'Not available', name: 'home-unavailable', query: 'without=eu' },
  { headline: 'Set up in Super users', name: 'home-unavailable-super', query: 'without=eu&superuser=1' },
  { headline: 'No models are set up for European Union only on this Nessie', name: 'home-emptied', query: 'org=eu&without=eu' },
  { headline: 'Studio can make a level stricter than the organisation', name: 'home-access', query: 'org=us&access=ultra:admins,max:admins&teamaccess=high:admins' },
  { headline: 'Where models run for Studio', name: 'home-team-admin', query: 'viewer=teamAdmin&org=us&access=ultra:admins' },
  { headline: 'Studio runs in European Union only.', name: 'home-team-admin-required', query: 'viewer=teamAdmin&org=eu&required=1' },
  { headline: 'Where models run', name: 'home-help-closed', query: 'org=us&help=0' },
  // The drawer is fixed to the viewport, so a full-page capture would tear it; this one is the viewport alone.
  { headline: 'Where models run', name: 'home-help-open', query: 'org=us&help=1', viewport: true },
  { headline: 'Only an organisation administrator', name: 'home-policy-forbidden', query: 'standing=forbidden' },
  { headline: 'could not be loaded', name: 'home-failed', query: 'residency=failed' },
  { headline: 'Could not load model levels', name: 'home-levels-failed', query: 'viewer=reader&levels=failed' },
  { headline: 'Where models run', name: 'home-no-team', query: 'org=us&noteam=1' },
  // Anybody else reads what applies to their team, and whom to ask.
  { headline: 'Ask Olivia Owner or Adam Admin.', name: 'home-reader', query: 'viewer=reader&org=eu&access=ultra:admins,max:no_one' },
  { headline: 'Studio runs Anywhere.', name: 'home-reader-anywhere', query: 'viewer=reader&contacts=0' },
  // Super users › Models and levels: the installation's plan.
  { headline: 'Teams here pay the standard price.', name: 'plan-global', query: 'page=plan&tab=global' },
  { headline: 'Only models served from United States endpoints.', name: 'plan-us', query: 'page=plan&tab=us' },
  { headline: 'Only models processed in the European Union.', name: 'plan-eu', query: 'page=plan&tab=eu' },
  { headline: 'default model', name: 'plan-builtin-global', query: 'page=plan&tab=global&state=builtin' },
  { headline: 'did not answer', name: 'plan-no-catalogue', query: 'page=plan&tab=eu&state=nocatalogue' },
  { headline: 'no longer in the model list', name: 'plan-withdrawn', query: 'page=plan&tab=global&state=withdrawn' },
  { headline: 'Every model this Nessie can run', name: 'plan-models', query: 'page=plan&tab=models' },
  { headline: 'Quick discovery', name: 'profiles-some', query: 'page=profiles&state=some' },
]
const THEMES = ['nessie', 'midnight']
const page = (query, theme) => `${ADMIN_URL}/e2e/models-home/index.html?${query}${query ? '&' : ''}theme=${theme}`

const reuseExisting = process.env.NESSIE_MODELS_HOME_REUSE_SERVER === '1'
if (!reuseExisting) await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const theme of THEMES) {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
      const tab = await context.newPage()
      const errors = []
      tab.on('pageerror', (error) => errors.push(String(error)))
      for (const screen of SCREENS) {
        await tab.goto(page(screen.query, theme), { timeout: 120_000 })
        await tab.locator('main').getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 60_000 })
        await tab.waitForTimeout(300)
        assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
          `${screen.name}/${width}: the page must not overflow horizontally`)
        const clippedControls = await tab.locator('[data-testid^="models-level-access-"] select').evaluateAll((selects) =>
          selects.filter((select) => {
            const row = select.closest('li')?.getBoundingClientRect()
            const bounds = select.getBoundingClientRect()
            return row && (bounds.right > row.right + 1 || bounds.left < row.left - 1)
          }).map((select) => select.getAttribute('aria-label')))
        assert.deepEqual(clippedControls, [], `${screen.name}/${width}: access controls must fit inside their row`)
        await tab.screenshot({
          animations: 'disabled', fullPage: !screen.viewport, path: resolve(output, `${screen.name}-${theme}-${width}.png`),
        })
      }

      // Each confirm, photographed from the real dialog.
      const confirms = [
        { name: 'confirm-organisation', query: 'org=global', open: async () => {
          await tab.getByTestId('models-residency').getByRole('radio', { name: /^European Union only\b/ }).click()
        } },
        { name: 'confirm-team', query: 'org=us', open: async () => {
          await tab.getByTestId('models-team-residency').getByRole('radio', { name: /^Anywhere\b/ }).click()
        } },
        { name: 'confirm-require', query: 'org=us&elsewhere=2&stricter=1', open: async () => {
          await tab.getByRole('switch', { name: 'Require these settings for every team' }).click()
        } },
        { name: 'confirm-release', query: 'org=eu&required=1&ownplace=3&stricter=1', open: async () => {
          await tab.getByRole('switch', { name: 'Require these settings for every team' }).click()
        } },
        { name: 'confirm-no-one', query: 'org=global', open: async () => {
          await tab.getByLabel('Who can choose Ultra in the organisation').selectOption('no_one')
        } },
      ]
      for (const confirm of confirms) {
        await tab.goto(page(`${confirm.query}&help=0`, theme), { timeout: 120_000 })
        await tab.getByTestId('models-level-low').waitFor({ timeout: 60_000 })
        await confirm.open()
        await tab.getByRole('dialog').getByTestId('models-confirm-lines').waitFor()
        await tab.waitForTimeout(300)
        await tab.screenshot({ animations: 'disabled', path: resolve(output, `${confirm.name}-${theme}-${width}.png`) })
      }
      assert.deepEqual(errors, [], `${theme}/${width}: no page errors`)
      await context.close()
    }
  }

  // What a picture cannot show, at one width each.
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const tab = await context.newPage()
    const open = async (query) => {
      await tab.goto(page(`${query}&help=0`, 'nessie'), { timeout: 120_000 })
      await tab.locator('main').getByText('Levels people choose from', { exact: true }).first().waitFor({ timeout: 60_000 })
    }
    const radios = (testId) => tab.getByTestId(testId).getByRole('radio')
      .evaluateAll((items) => items.map((item) => item.value))
    const checked = (testId) => tab.getByTestId(testId).getByRole('radio', { checked: true }).getAttribute('value')

    for (const query of ['residency=failed', 'viewer=reader&levels=failed']) {
      await tab.goto(page(`${query}&org=eu&help=0`, 'nessie'), { timeout: 120_000 })
      const alert = tab.locator('main').getByRole('alert')
      await alert.getByRole('button', { name: 'Retry' }).click()
      await tab.getByTestId('models-level-ultra').waitFor()
      assert.equal(await alert.count(), 0)
      if (query.includes('reader')) assert.equal(await tab.getByRole('radio').count(), 0)
      else assert.equal(await checked('models-residency'), 'eu')
    }

    // Both the page header and the help panel can close the panel.
    await open('org=us')
    const showHelp = tab.getByRole('button', { name: 'Show help', exact: true })
    const hideHelp = tab.getByRole('button', { name: 'Hide help', exact: true })
    const headerAction = hideHelp.and(tab.locator('[data-page-header-action="site-agent-help"]'))
    const closePanel = tab.getByTestId('help-rail').getByRole('button', { name: 'Hide help', exact: true })
    const railsShown = () => tab.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid="help-rail"]'))
        .filter((rail) => rail.closest('[aria-hidden="true"]') === null).length)
    assert.equal(await showHelp.count(), 1)
    assert.equal(await railsShown(), 0)
    // On phones the drawer covers the page header.
    for (const dismiss of width === 390 ? [closePanel] : [closePanel, headerAction]) {
      await showHelp.click()
      await closePanel.waitFor()
      if (width !== 390) await headerAction.waitFor()
      assert.equal(await railsShown(), 1)
      await dismiss.click()
      await showHelp.waitFor()
      await closePanel.waitFor({ state: 'hidden' })
      assert.equal(await railsShown(), 0)
    }

    // Three places, in one order, with their price tags; the team adds Follow the organisation.
    assert.deepEqual(await radios('models-residency'), ['global', 'us', 'eu'])
    assert.deepEqual(await radios('models-team-residency'), ['follow', 'global', 'us', 'eu'])
    assert.equal(await checked('models-team-residency'), 'follow')
    assert.deepEqual(await tab.getByTestId('models-residency').getByTestId('models-price-tag').allTextContents(),
      ['Standard price', '10% more', '10% more'])
    await tab.getByTestId('models-surcharge-note').getByText('It goes to them, not to Nessie.', { exact: false }).waitFor()

    // A place change asks first, Cancel changes nothing, and the dialog's lines come from the ladders.
    const eu = tab.getByTestId('models-residency').getByRole('radio', { name: /^European Union only\b/ })
    await eu.click()
    const dialog = tab.getByRole('dialog')
    await dialog.getByText('Use European Union only?', { exact: true }).waitFor()
    await dialog.getByText('In European Union only, Ultra runs on Claude Opus 5.5 instead of Claude Fable 5.2.').waitFor()
    await dialog.getByText('The price stays the same: 10% more than Anywhere.').waitFor()
    await dialog.getByRole('button', { exact: true, name: 'Cancel' }).click()
    assert.equal(await checked('models-residency'), 'us', 'Cancel changes nothing')
    await eu.click()
    await tab.getByRole('dialog').getByRole('button', { exact: true, name: 'Use European Union only' }).click()
    assert.equal(await checked('models-residency'), 'eu')
    await tab.getByTestId('models-team-residency').getByText('Follow the organisation (European Union only)').waitFor()

    // A team follows or chooses any place, and going back to following is its own answer.
    const teamPlaces = tab.getByTestId('models-team-residency')
    await teamPlaces.getByRole('radio', { name: /^Anywhere\b/ }).click()
    await tab.getByRole('dialog').getByText('Requests from Studio may be processed in any region.').waitFor()
    await tab.getByRole('dialog').getByRole('button', { exact: true, name: 'Use Anywhere' }).click()
    assert.equal(await checked('models-team-residency'), 'global')
    await teamPlaces.getByRole('radio', { name: /^Follow the organisation \(European Union only\)/ }).click()
    await tab.getByRole('dialog').getByText('Follow the organisation in Studio?', { exact: true }).waitFor()
    await tab.getByRole('dialog').getByRole('button', { exact: true, name: 'Follow the organisation' }).click()
    assert.equal(await checked('models-team-residency'), 'follow')

    // The switch saves as pressed when it moves nobody, and the team's section turns read-only.
    const require = tab.getByRole('switch', { name: 'Require these settings for every team' })
    await require.click()
    assert.equal(await tab.getByRole('dialog').count(), 0, 'nothing moves, so nothing is asked')
    await tab.getByTestId('models-team-residency-required').waitFor()
    assert.equal(await tab.getByTestId('models-team-residency').count(), 0)
    await tab.getByTestId('models-levels-required').waitFor()
    assert.equal(await tab.getByLabel(/Who can choose .* in Studio/).count(), 0, 'one select per level while required')

    // It asks when teams move, saying how many.
    await open('org=us&elsewhere=2&stricter=1')
    await tab.getByRole('switch', { name: 'Require these settings for every team' }).click()
    await tab.getByRole('dialog').getByText('2 teams run somewhere else and will move to United States only.').waitFor()
    await tab.getByRole('dialog').getByRole('button', { exact: true, name: 'Require for every team' }).click()
    await tab.getByTestId('models-team-residency-required').waitFor()
    await open('org=us&required=1&ownplace=3')
    await tab.getByRole('switch', { name: 'Require these settings for every team' }).click()
    await tab.getByRole('dialog').getByText('3 teams go back to the place they chose before.').waitFor()
    await tab.getByRole('dialog').getByRole('button', { exact: true, name: 'Cancel' }).click()

    // Who can choose a level: a team only stricter; No one asks first when agents are on it.
    await open('org=global&access=high:admins')
    assert.deepEqual(await tab.getByLabel('Who can choose High in Studio').locator('option')
      .evaluateAll((options) => options.map((option) => option.value)), ['follow', 'no_one'])
    assert.deepEqual(await tab.getByLabel('Who can choose Low in Studio').locator('option')
      .evaluateAll((options) => options.map((option) => option.value)), ['follow', 'admins', 'no_one'])
    await tab.getByLabel('Who can choose Low in the organisation').selectOption('admins')
    assert.equal(await tab.getByRole('dialog').count(), 0, 'Everyone to Admins only moves nobody')
    await tab.getByLabel('Who can choose Ultra in the organisation').selectOption('no_one')
    await tab.getByRole('dialog').getByText('4 agents are on Ultra. They will run on Max from their next run.').waitFor()
    await tab.getByRole('dialog').getByRole('button', { exact: true, name: 'Stop offering Ultra' }).click()
    assert.equal(await tab.getByLabel('Who can choose Ultra in the organisation').inputValue(), 'no_one')

    // The last level open to anybody cannot be closed.
    await open('org=global&access=low:no_one,medium:no_one,high:no_one,xhigh:no_one,max:no_one')
    await tab.getByLabel('Who can choose Ultra in the organisation').selectOption('no_one')
    await tab.getByRole('alert').getByText('At least one level must stay available. Nothing was changed.').waitFor()
    assert.equal(await tab.getByLabel('Who can choose Ultra in the organisation').inputValue(), 'everyone')

    // A team's own admin changes the team's part only.
    await open('viewer=teamAdmin&org=us&access=ultra:admins')
    assert.equal(await tab.getByTestId('models-residency').count(), 0, 'the organisation\'s place is not theirs')
    assert.deepEqual(await radios('models-team-residency'), ['follow', 'global', 'us', 'eu'])
    assert.equal(await tab.getByLabel(/in the organisation$/).count(), 0)
    assert.equal(await tab.getByLabel(/in Studio$/).count(), 6)

    // A member reads it; nothing is a control.
    await open('viewer=reader&org=eu&access=ultra:admins,max:no_one')
    await tab.getByTestId('models-residency-in-force')
      .getByText('Studio runs in European Union only.', { exact: false }).waitFor()
    await tab.getByTestId('models-residency-in-force')
      .getByText('This is your organisation’s default. Studio has not chosen its own.', { exact: false }).waitFor()
    assert.equal(await tab.getByRole('radio').count(), 0)
    assert.equal(await tab.locator('main').getByRole('switch').count(), 0)
    assert.equal(await tab.locator('main select').count(), 0)
    await tab.getByTestId('models-level-ultra').getByText('Only admins can choose this level.').waitFor()
    await tab.getByTestId('models-level-max').getByText('Not offered here.').waitFor()

    // Super users: a tab per place, Standard and Deep thinking in the provider's own values.
    await tab.goto(page('page=plan&tab=eu&help=0', 'nessie'), { timeout: 120_000 })
    await tab.getByTestId('tier-plan-eu').waitFor({ timeout: 60_000 })
    // On a phone the strip folds into a menu; the order is the same either way.
    if (width === 1280) {
      assert.deepEqual(await tab.locator('[data-testid^="tier-plan-tab-"]').evaluateAll((items) =>
        items.map((item) => item.dataset.testid.replace('tier-plan-tab-', ''))), ['global', 'us', 'eu', 'models'])
    }
    assert.equal(await tab.getByLabel('Standard thinking for Ultra').inputValue(), 'max')
    assert.equal(await tab.getByLabel('Deep thinking for Ultra').inputValue(), '', 'Deep is not offered at max')
    await tab.getByTestId('tier-plan-eu-deep-long-medium').waitFor()
    await tab.getByLabel('Standard thinking for High').selectOption('xhigh')
    assert.equal(await tab.getByLabel('Deep thinking for High').inputValue(), 'max', 'Deep moves above Standard')
    await context.close()
  }
  console.log(`AI models pictures taken: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
