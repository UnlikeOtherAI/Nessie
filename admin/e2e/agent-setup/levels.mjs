import assert from 'node:assert/strict'

import { SETTLE_MS, expectEventually, waitForWrites, writesTo } from './harness.mjs'

/**
 * Where the levels are set (docs/plans/2026-10-05-agent-setup-modes.md →
 * "Advanced › Default model levels" and Verification cases 9 and 10): the
 * installation's setup with the estimates people are shown, saved as one
 * write; and an organisation choosing the installation's defaults or its own.
 */

const INSTALLATION = '/api/inference/model-tiers/installation'
const SETTINGS = '/api/inference/model-tiers/settings'
const AFTER_SAVE = 'The estimate appears once this is saved.'

const previews = (page) => page.locator('[data-testid^="installation-model-levels-preview-"]').evaluateAll((lines) =>
  lines.map((line) => [Number(line.dataset.testid.replace('installation-model-levels-preview-', '')), line.textContent]))

const shown = (estimate) => `Shown to people now: ${estimate}`

/** Case 9: five rows, the preview under each saved level, one PUT per Save, and the gate. */
const installation = async (harness) => {
  const page = await harness.open('scenario=installation')
  const section = page.getByTestId('installation-model-levels')
  await section.waitFor({ timeout: SETTLE_MS })
  assert.equal(await section.locator('[data-testid^="installation-model-levels-level-"]').count(), 5)
  assert.deepEqual(await previews(page), [
    [1, shown('10,000 credits ≈ 12,000 replies or 540 longer tasks')],
    [2, shown('10,000 credits ≈ 2,400 replies or 100 longer tasks')],
    [3, shown('10,000 credits ≈ 230 replies or 10 longer tasks')],
  ], 'a line under each saved level, none under a level without a model')
  const reference = section.getByLabel('Show what this many credits buy')
  const rate = section.getByLabel('Credits used per US$1 of model cost')
  assert.equal(await reference.inputValue(), '10000')
  assert.equal(await rate.inputValue(), '1300')
  const save = section.getByRole('button', { exact: true, name: 'Save levels' })
  assert.equal(await save.isDisabled(), true, 'nothing to save yet')
  await harness.shoot(page, 'installation')

  // A level moved to another model has no figure until it is saved.
  const standard = section.getByTestId('installation-model-levels-level-2')
  await standard.getByRole('combobox').click()
  await page.getByRole('listbox').getByText('GPT-5', { exact: true }).click()
  await section.getByTestId('installation-model-levels-preview-2').getByText(AFTER_SAVE, { exact: true }).waitFor()

  // A conversion out of range is refused on its own field, and blocks Save.
  await rate.fill('0')
  await section.getByText('Enter a whole number between 1 and 1,000,000, or leave it blank.', { exact: true }).waitFor()
  assert.equal(await save.isDisabled(), true)
  await harness.shoot(page, 'installation-rate-refused')
  await rate.fill('1300')
  // The lock saves as it is pressed: the saved setup with only the lock moved.
  await section.getByRole('switch', { name: 'Organisations can\'t set their own levels' }).click()
  let writes = await waitForWrites(page, INSTALLATION, 1)
  assert.equal(writes[0].method, 'PUT')
  assert.equal(writes[0].body.locked, true, 'the switch saved on its own')
  assert.notEqual(writes[0].body.value.tiers.find((tier) => tier.level === 2)?.model, 'gpt-5',
    'the level being changed waits for Save')
  assert.equal(await save.isDisabled(), false, 'the rest is still to save')
  await save.click()
  writes = await waitForWrites(page, INSTALLATION, 2)
  assert.equal(writes[1].method, 'PUT')
  assert.deepEqual(writes[1].body, {
    locked: true,
    value: {
      creditsPerUsd: 1300,
      enabled: false,
      referenceCredits: 10_000,
      tiers: [
        { label: null, level: 1, model: 'gpt-5-nano', provider: 'openai' },
        { label: null, level: 2, model: 'gpt-5', provider: 'openai' },
        { label: null, level: 3, model: 'claude-sonnet-5', provider: 'anthropic' },
      ],
    },
  }, 'the whole value and the lock, and no estimate')
  // The answer's preview, worked out for the new model.
  await expectEventually(async () => (await previews(page))[1], [
    2, shown('10,000 credits ≈ 480 replies or 21 longer tasks'),
  ], 'the saved level shows what people are shown now')
  await harness.shoot(page, 'installation-saved')

  // No conversion: this Nessie does not charge credits, so nobody sees an estimate.
  await rate.fill('')
  await save.click()
  writes = await waitForWrites(page, INSTALLATION, 3)
  assert.equal(writes[2].body.value.creditsPerUsd, null, 'a blank conversion is sent as null')
  assert.equal(writes[2].body.locked, true)
  await expectEventually(() => previews(page), [], 'no estimate is previewed without a conversion')
  await harness.close(page)

  const empty = await harness.open('scenario=installation&installation=empty')
  const emptySection = empty.getByTestId('installation-model-levels')
  await emptySection.waitFor({ timeout: SETTLE_MS })
  assert.deepEqual(await previews(empty), [])
  assert.equal(await emptySection.getByLabel('Show what this many credits buy').inputValue(), '1000')
  assert.equal(await emptySection.getByLabel('Credits used per US$1 of model cost').inputValue(), '')
  await harness.close(empty)

  const stranger = await harness.open('scenario=installation&super=0')
  await stranger.getByText('Instance super-admin access required', { exact: true }).waitFor({ timeout: SETTLE_MS })
  assert.equal(await stranger.getByTestId('installation-model-levels').count(), 0)
  await harness.shoot(stranger, 'installation-not-operator')
  await harness.close(stranger)
}

const USE_INSTALLATION = 'Nessie’s defaults'
const USE_OWN = 'Our own'

/** Case 10: an organisation's source choice, its read-only inherited ladder, value null, and the lock. */
const organisation = async (harness) => {
  const page = await harness.open('scenario=organisation')
  const section = page.getByTestId('model-tiers-organization')
  await section.getByRole('heading', { name: 'Simple choices' }).waitFor({ timeout: SETTLE_MS })
  assert.equal(await section.getByRole('radio', { name: USE_INSTALLATION }).isChecked(), true)
  await section.getByText(
    'You’re using Nessie’s 3 default choices. People can also pick any model by name.',
    { exact: true },
  ).waitFor()
  assert.equal(await section.getByLabel(/Name people see for level/).count(), 0, 'the installation\'s levels are read-only')
  assert.equal(await section.getByRole('button', { name: 'Save' }).count(), 0, 'nothing to save')
  await harness.shoot(page, 'organisation-inherits')
  await harness.close(page)

  const own = await harness.open('scenario=organisation&own=1')
  const ownSection = own.getByTestId('model-tiers-organization')
  await ownSection.getByRole('radio', { name: USE_OWN }).waitFor({ timeout: SETTLE_MS })
  assert.equal(await ownSection.getByRole('radio', { name: USE_OWN }).isChecked(), true)
  assert.ok(await ownSection.getByLabel(/Name people see for level/).count() > 0, 'its own ladder is editable')
  await harness.shoot(own, 'organisation-own')
  await ownSection.getByRole('radio', { name: USE_INSTALLATION }).click()
  await ownSection.getByRole('button', { exact: true, name: 'Save' }).click()
  await ownSection.getByText('Simple model choices saved.', { exact: true }).waitFor({ timeout: SETTLE_MS })
  const writes = await writesTo(own, SETTINGS)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].method, 'PUT')
  assert.deepEqual(writes[0].body, { locked: false, scope: 'organization', value: null })
  await harness.close(own)

  const locked = await harness.open('scenario=organisation&locked=installation')
  const lockedSection = locked.getByTestId('model-tiers-organization')
  await lockedSection.getByText(
    'Whoever runs this Nessie has locked these choices for every organisation.',
    { exact: true },
  ).waitFor({ timeout: SETTLE_MS })
  // A locked ladder is read-only: no source choice, no names to type, nothing to save.
  assert.equal(await lockedSection.getByRole('radio').count(), 0, 'no source choice under a lock')
  assert.equal(await lockedSection.getByLabel(/Name people see for level/).count(), 0, 'the locked levels are read-only')
  assert.equal(await lockedSection.getByRole('button', { name: 'Save' }).count(), 0, 'nothing to save under a lock')
  await harness.shoot(locked, 'organisation-locked-by-installation')
  await harness.close(locked)

  // Without installation levels there is nothing to inherit, so no choice is offered.
  const alone = await harness.open('scenario=organisation&installation=empty')
  const aloneSection = alone.getByTestId('model-tiers-organization')
  await aloneSection.getByRole('heading', { name: 'Simple choices' }).waitFor({ timeout: SETTLE_MS })
  await aloneSection.getByLabel(/Name people see for level/).first().waitFor()
  assert.equal(await aloneSection.getByRole('radio', { name: USE_INSTALLATION }).count(), 0)
  await harness.close(alone)
}

export const levelsCases = async (harness) => {
  await installation(harness)
  await organisation(harness)
}
