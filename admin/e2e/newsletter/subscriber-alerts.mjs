import assert from 'node:assert/strict'

const helper = '60000000-0000-4000-8000-000000000003'
const unavailable = '60000000-0000-4000-8000-000000000099'
const choice = (tab, name) => tab.getByRole('combobox', { name, exact: true })

export const verifyAlertDelivery = async ({ tab, width, see, shoot }) => {
  await see(tab, 'New subscriber alerts')
  const delivery = choice(tab, 'Tell me by')
  const agent = choice(tab, 'Message from')
  const frequency = choice(tab, 'How often')
  // A fresh document resets the in-memory preferences. Distinguish a dev-server reload from a lost save.
  let reloaded = false
  const navigated = (frame) => { if (frame === tab.mainFrame()) reloaded = true }
  tab.on('framenavigated', navigated)
  try {
    console.log(`Newsletter ${width}px: choose a sender for subscriber alerts`)
    await delivery.selectOption('notification')
    await see(tab, 'On weekdays, messages arrive when you are online after midnight, or by 7 a.m. in Europe/London')
    assert.equal(await agent.inputValue(), '')
    await agent.selectOption(helper)
    assert.equal(await agent.inputValue(), helper)
    await shoot(tab, `subscriber-alerts-agent-${width}.png`, { fullPage: true })
    await frequency.selectOption('daily')
    await delivery.selectOption('email')
    await see(tab, 'Emails are spread between 1 and 4 a.m. in Europe/London.')
    assert.equal(await frequency.inputValue(), 'daily')
    assert.equal(await agent.count(), 0)
    await shoot(tab, `subscriber-alerts-choice-${width}.png`, { fullPage: true })
    // Reopening the sender control reads the saved preference, not the select's optimistic value.
    await delivery.selectOption('notification')
    assert.equal(await agent.inputValue(), helper)
    assert.equal(await frequency.inputValue(), 'daily')
  } catch (cause) {
    if (reloaded) throw new Error('The newsletter fixture reloaded during subscriber alert changes.', { cause })
    console.error('Subscriber alert delivery after failure:', await delivery.inputValue({ timeout: 1000 }).catch(() => 'absent'))
    throw cause
  } finally {
    tab.off('framenavigated', navigated)
  }
  assert.equal(reloaded, false, 'subscriber alerts are saved without reloading the fixture')
}

export const verifyUnavailableSender = async ({ tab, reopen }) => {
  const agent = choice(tab, 'Message from')
  const delivery = choice(tab, 'Tell me by')
  assert.equal(await agent.inputValue(), unavailable)
  await agent.selectOption('')
  await tab.getByText('Your chosen agent is no longer available', { exact: false }).waitFor({ state: 'detached' })
  assert.equal(await agent.inputValue(), '')
  for (const channel of ['off', 'email']) {
    await reopen()
    assert.equal(await agent.inputValue(), unavailable)
    await delivery.selectOption(channel)
    await agent.waitFor({ state: 'detached' })
    assert.equal(await delivery.inputValue(), channel)
    await delivery.selectOption('notification')
    assert.equal(await agent.inputValue(), '')
    assert.equal(await choice(tab, 'How often').inputValue(), 'daily')
  }
}
