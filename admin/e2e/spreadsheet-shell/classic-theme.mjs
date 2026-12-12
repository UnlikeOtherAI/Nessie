import assert from 'node:assert/strict'

export const WORKBOOK_APP_THEMES = [
  'nessie', 'nebula', 'daylight', 'blckwhte', 'midnight', 'forest', 'ocean',
  'sunset', 'rose', 'graphite', 'sandstone', 'contrast', 'custom:spreadsheet', 'organization',
]

export const setAppTheme = (page, theme) => page.evaluate(next => {
  const root = document.documentElement
  root.dataset.theme = next
  root.style.cssText = next.startsWith('custom:') || next === 'organization'
    ? 'color-scheme:dark;--panel:#32102c;--main:#160c20;--tx:#fff0f8;--tx2:#ffe0ef;'
      + '--sep:#643956;--accent:#f472b6;--accent-soft:#662747;--main-hover:#542443;'
      + '--border-strong:#925a80;--on-accent:#160c20'
    : ''
}, theme)

export const assertClassicWorkbook = async (page, label) => {
  const sampled = await page.evaluate(() => {
    const root = document.querySelector('.ic-root')
    const canvas = document.querySelector('.ic-worksheet-sheet-canvas')
    if (!root || !canvas) return null
    const styles = getComputedStyle(root)
    // A10 is empty in the real fixture. Its centre avoids text and grid lines,
    // and remains visible on a phone as well as a desktop.
    const point = window.__spreadsheetShell.cellPoint(10, 1)
    const rect = canvas.getBoundingClientRect()
    const pixel = Array.from(canvas.getContext('2d').getImageData(
      Math.round((point.x - rect.left) * canvas.width / rect.width),
      Math.round((point.y - rect.top) * canvas.height / rect.height), 1, 1,
    ).data)
    return {
      black: styles.getPropertyValue('--palette-common-black').trim(),
      pixel,
      scheme: styles.colorScheme,
      white: styles.getPropertyValue('--palette-common-white').trim(),
    }
  })
  assert.ok(sampled, `${label}: the workbook rendered`)
  assert.equal(sampled.white, 'rgb(255, 255, 255)', `${label}: white surface`)
  assert.equal(sampled.black, 'rgb(17, 24, 39)', `${label}: dark text`)
  assert.equal(sampled.scheme, 'light', `${label}: light native controls`)
  assert.deepEqual(sampled.pixel, [255, 255, 255, 255], `${label}: white canvas cell`)
}

export const assertThemeSwitchKeepsEdit = async page => {
  const target = await page.evaluate(() => window.__spreadsheetShell.cellPoint(10, 1))
  await page.mouse.click(target.x, target.y)
  await page.keyboard.type('classic white')
  const editor = page.locator('.ic-worksheet-editor-wrapper textarea').filter({ visible: true })
  await editor.waitFor()
  await setAppTheme(page, 'midnight')
  await page.waitForTimeout(100)
  assert.equal(await editor.inputValue(), 'classic white', 'theme switch retains the pending edit')
  await page.keyboard.press('Escape')
}
