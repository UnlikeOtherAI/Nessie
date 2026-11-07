import assert from 'node:assert/strict'

export const settleChatRail = async (page) => {
  await page.getByTestId('help-rail').filter({ visible: true }).waitFor()
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-nessie-assistant-panel][data-nessie-site-agent-ignore]')
    if (!host) return true // The local pilot waits for its own Sheet animations.
    const panel = host.querySelector('[role="dialog"]')
    const threshold = getComputedStyle(document.documentElement).getPropertyValue('--breakpoint-lg').trim()
    if (matchMedia(`(min-width: ${threshold})`).matches) return !panel
    if (!panel || panel.getAnimations().some((animation) => animation.playState === 'running')) return false
    const bounds = panel.getBoundingClientRect()
    return bounds.left >= 0 && Math.abs(bounds.right - innerWidth) < 1
  })
}

/** Open Chat through the screen action, including the existing narrow-header More menu. */
export const openChatDoorway = async (page, { hasHelp, mode = 'Assistant' }) => {
  const label = 'Assistant'
  const direct = page.getByRole('button', { name: label, exact: true }).filter({ visible: true })
  const more = page.getByRole('button', { name: 'More page actions', exact: true }).filter({ visible: true })
  // Lazy localization and route mounting can finish after document navigation. Observe a real doorway before choosing.
  await direct.or(more).first().waitFor()
  let focusLabel = label
  if (await direct.count()) {
    assert.equal(await direct.count(), 1, 'Exactly one visible assistant doorway')
    await direct.click()
  } else {
    focusLabel = 'More page actions'
    await more.first().click()
    const item = page.getByRole('menuitem', { name: label, exact: true })
    assert.equal(await item.count(), 1, 'Exactly one assistant entry in More')
    await item.click()
  }

  const tabs = page.getByRole('tablist', { name: 'Help and assistant', exact: true })
  if (hasHelp) {
    await tabs.waitFor({ state: 'visible' })
    if (mode !== null) await page.getByRole('tab', { name: mode, exact: true }).click()
  } else {
    assert.equal(await tabs.count(), 0, 'A page without written guidance opens Chat directly and has no tabs')
  }
  await settleChatRail(page)
  return { focusLabel, entryPoint: focusLabel === 'More page actions' ? 'overflow' : 'direct' }
}

export const closeChatRail = async (page, { hasHelp }) => {
  await page.getByTestId('help-rail').getByRole('button', { name: hasHelp ? 'Hide help' : 'Close', exact: true }).click()
  await page.getByTestId('help-rail').waitFor({ state: 'hidden' })
}
