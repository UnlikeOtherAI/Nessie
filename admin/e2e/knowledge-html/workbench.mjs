// The controls of the HTML workbench, as a person finds them.

/** Picks Preview, Code or Side by side: from the strip, or from its dropdown on a narrow pane. */
export async function chooseHtmlView(page, view) {
  const item = page.getByTestId(`html-view-${view}`)
  if (!(await item.isVisible())) await page.getByRole('button', { name: 'View', exact: true }).click()
  await item.click()
}

/** The code editor's text area. `fill` replaces the whole source, as select-all and typing would. */
export const htmlCode = page => page.getByRole('textbox', { name: 'HTML source' })

export async function replacePreviewLine(page, paragraph, replacement) {
  await paragraph.click()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  await page.keyboard.insertText(replacement)
}

export const interactiveSwitch = page => page.getByRole('switch', { name: 'Interactive preview' })
