/** Match pointer, fonts and settled header geometry before comparing revisions. */
export const computerScreenshot = async (page, path) => {
  if (page.viewportSize().width === 390) await page.touchscreen.tap(389, 899)
  else await page.mouse.move(page.viewportSize().width - 1, 899)
  await page.waitForFunction(() => document.fonts.status === 'loaded', undefined, { timeout: 15_000 })
  await page.waitForTimeout(350)
  await page.screenshot({ path, fullPage: true, animations: 'disabled' })
}
