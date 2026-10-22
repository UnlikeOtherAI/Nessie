import assert from 'node:assert/strict'

/** Open Chat through the screen action, including the existing narrow-header More menu. */
export const openChatDoorway = async (page, { hasHelp, mode = 'Chat' }) => {
  const label = hasHelp ? 'Help and chat' : 'Chat'
  const direct = page.getByRole('button', { name: label, exact: true }).filter({ visible: true })
  let focusLabel = label
  if (await direct.count()) {
    await direct.first().click()
  } else {
    focusLabel = 'More page actions'
    await page.getByRole('button', { name: 'More page actions', exact: true }).filter({ visible: true }).first().click()
    await page.getByRole('menuitem', { name: label, exact: true }).click()
  }

  const tabs = page.getByRole('tablist', { name: 'Help and chat', exact: true })
  if (hasHelp) {
    await tabs.waitFor({ state: 'visible' })
    await page.getByRole('tab', { name: mode, exact: true }).click()
  } else {
    assert.equal(await tabs.count(), 0, 'A page without written guidance opens Chat directly and has no tabs')
  }
  return { focusLabel, entryPoint: focusLabel === 'More page actions' ? 'overflow' : 'direct' }
}

export const closeChatRail = async (page, { hasHelp }) => {
  await page.getByTestId('help-rail').getByRole('button', { name: hasHelp ? 'Hide help' : 'Close', exact: true }).click()
}
