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

// Read the bytes named by the listing, even when an in-place edit reuses its ID.
export async function readHtmlDraft(apiUrl, pageId, token, readHead) {
  const headers = { authorization: `Bearer ${token}` }
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const version = await readHead()
    const path = `/api/v1/knowledge/pages/${pageId}/versions/${version.id}/download`
    const response = await fetch(`${apiUrl}${path}?draftRevision=${version.draftRevision ?? 0}`, { headers })
    if (response.ok) return { ...version, text: await response.text() }
    if (response.status !== 409 && response.status !== 404) throw new Error(`Download returned ${response.status}`)
  }
  throw new Error('The HTML draft kept changing while it was read')
}

/** Turns the page into the working thing, scripts and all, and back. */
export const tryButton = page => page.getByTestId('html-try')
