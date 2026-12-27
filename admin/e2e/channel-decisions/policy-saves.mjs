import assert from 'node:assert/strict'

/** Start in How agents respond with the default policy. Only the channel API is substituted. */
export const checkPolicySaves = async (page) => {
  const guidance = page.getByLabel('Channel guidance')
  const confidence = page.getByLabel('Minimum confidence (%)')
  const enabled = page.getByRole('switch', { name: 'Use Jev for this channel' })
  const conflict = page.getByRole('alert').filter({ hasText: 'Updated by someone else just now' })
  const policies = () => page.evaluate(() => window.__channelDecisionsFixture.writes
    .filter((body) => body.decisionPolicy).map((body) => body.decisionPolicy))
  const hold = () => page.evaluate(() => window.__channelDecisionsFixture.holdNextSave())
  const held = () => page.waitForFunction(() => window.__channelDecisionsFixture.saving())
  const release = () => page.evaluate(() => window.__channelDecisionsFixture.releaseSave())

  // Blur would flush the valid prefix after the person finished on an invalid number.
  await confidence.fill('9')
  await confidence.fill('999')
  await confidence.blur()
  await page.getByRole('alert').waitFor()
  await enabled.click()
  await page.waitForFunction(() => window.__channelDecisionsFixture.saved().decisionPolicy?.enabled)
  const [first] = await policies()
  assert.equal(first.enabled, true, 'the switch is the first change')
  assert.equal(first.minimumProbability, 0.8, 'the invalid confidence leaves the stored threshold alone')
  assert.equal(await confidence.inputValue(), '999', 'the incomplete edit stays available for correction')
  await confidence.fill('85')
  await confidence.blur()
  await page.waitForFunction(() => window.__channelDecisionsFixture.saved().decisionPolicy.minimumProbability === 0.85)

  // A directory event can acknowledge this editor's own PATCH before the response.
  await hold()
  await guidance.fill('  První úprava  ')
  await guidance.blur()
  await held()
  await page.waitForFunction(() => window.__channelDecisionsFixture.saved().decisionPolicy.instructions === 'První úprava')
  assert.equal(await conflict.count(), 0, 'our own trimmed text must not signal an external edit')
  await guidance.fill('Druhá úprava')
  await guidance.blur()
  await release()
  await page.waitForFunction(() => window.__channelDecisionsFixture.saved().decisionPolicy.instructions === 'Druhá úprava')
  assert.equal(await guidance.inputValue(), 'Druhá úprava')
  assert.equal(await conflict.count(), 0)

  // Another editor restores the preceding switch setting while a newer request is pending.
  await hold()
  await enabled.click()
  await held()
  await guidance.fill('Must not be sent')
  await guidance.blur()
  await page.evaluate(() => {
    const fixture = window.__channelDecisionsFixture
    fixture.refresh({ decisionPolicy: { ...fixture.saved().decisionPolicy, enabled: true } })
  })
  await conflict.waitFor()
  assert.equal(await guidance.inputValue(), 'Druhá úprava')
  assert.equal(await enabled.isChecked(), true)
  await release()
  await confidence.fill('87')
  await confidence.blur()
  await page.waitForFunction(() => window.__channelDecisionsFixture.saved().decisionPolicy.minimumProbability === 0.87)
  assert.deepEqual((await policies()).slice(2).map(({ instructions, enabled }) => [instructions, enabled]), [
    ['První úprava', true], ['Druhá úprava', true], ['Druhá úprava', false], ['Druhá úprava', true],
  ])

  // Access can change without a policy change, including while typing.
  await guidance.fill('No authority to save this')
  await page.evaluate(() => window.__channelDecisionsFixture.refresh({ viewerCanManage: false }))
  await page.getByText('Only members of this channel, or an organisation owner or admin, can change how its agents respond.').waitFor()
  assert.equal(await guidance.isDisabled(), true)
  assert.equal(await guidance.inputValue(), 'Druhá úprava')
  await page.evaluate(() => window.__channelDecisionsFixture.refresh({ viewerCanManage: true }))
  await page.getByRole('switch', { name: 'Use Jev for this channel', disabled: false }).waitFor()
  await enabled.click()
  await page.waitForFunction(() => !window.__channelDecisionsFixture.saved().decisionPolicy.enabled)
  assert.equal((await policies()).length, 7, 'access restoration cannot replay an old draft')
  assert.equal((await policies()).at(-1).instructions, 'Druhá úprava')

  await page.evaluate(() => window.__channelDecisionsFixture.failNextSave())
  await enabled.click()
  const retry = page.getByRole('alert').getByRole('button', { name: 'Retry' })
  await retry.waitFor()
  assert.equal(await enabled.isChecked(), false)
  await retry.click()
  await page.waitForFunction(() => window.__channelDecisionsFixture.saved().decisionPolicy.enabled)
  assert.equal(await enabled.isChecked(), true)
  assert.equal((await policies()).length, 8)
}
