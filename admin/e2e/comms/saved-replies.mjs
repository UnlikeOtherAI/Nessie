import { assertSiteAgentCoverage, siteAgentClick, siteAgentFill } from '../site-agent-clients/browser.mjs'

const assert = (value, message) => { if (!value) throw new Error(message) }

export const waitForSavedReplyRow = async (page, label, errors, consoleErrors) => {
  try {
    await page.getByRole('table').getByText('Launch update', { exact: true }).waitFor({ timeout: 12_000 })
  } catch (error) {
    const rendered = await page.evaluate(() => ({
      headings: [...document.querySelectorAll('h1,h2,h3')]
        .filter((element) => element.getBoundingClientRect().width > 0)
        .map((element) => element.innerText.trim()).filter(Boolean).slice(0, 20),
      visibleText: document.body.innerText.slice(0, 2_000),
    })).catch(() => ({ headings: [], visibleText: '<document unavailable>' }))
    console.error(`Saved replies ${label} diagnostic: ${JSON.stringify({ rendered,
      browserErrors: errors.slice(-20).map((entry) => entry.slice(0, 500)),
      consoleErrors: consoleErrors.slice(-20).map((entry) => entry.slice(0, 500)),
    })}`)
    throw error
  }
}

export const walkSavedReplyWebmcp = async ({ adminUrl, errors, fixture, page, shot, consoleErrors }) => {
  await page.getByRole('heading', { name: 'Saved replies' }).waitFor()
  await waitForSavedReplyRow(page, 'desktop', errors, consoleErrors)
  await assertSiteAgentCoverage(page, 'saved-replies-list')
  await shot(page, 'saved-replies-desktop')
  await siteAgentClick(page, 'New reply')
  await page.getByRole('dialog', { name: 'Save reply' }).waitFor()
  await assertSiteAgentCoverage(page, 'saved-reply-create-dialog')
  await shot(page, 'saved-reply-new-dialog-desktop')
  await siteAgentClick(page, 'Cancel')
  await siteAgentClick(page, 'Import')
  const importDialog = page.getByRole('dialog', { name: 'Import source export' })
  await importDialog.waitFor()
  await assertSiteAgentCoverage(page, 'saved-reply-import-dialog')
  await shot(page, 'saved-reply-import-dialog-desktop')
  const imports = []
  await page.route(`**/api/knowledge-base/spaces/${fixture.ids.space}/saved-reply-import`, async (route) => {
    imports.push(route.request().postDataJSON().exportJson)
    await route.fulfill({ json: { data: { created: 1, updated: 0, unchanged: 0 } } })
  })
  const picker = importDialog.locator('input[type=file]')
  const file = (contents) => ({ name: 'replies.json', mimeType: 'application/json', buffer: Buffer.from(contents) })
  await picker.setInputFiles(file('invalid JSON'))
  await importDialog.getByText(/The export could not be imported/).waitFor()
  assert(imports.length === 0, 'Invalid JSON reached the import API')
  const exportJson = JSON.stringify([{ sourceId: 'test', title: 'Test reply', body: 'Test body.', topic: 'Test' }])
  await picker.setInputFiles(file(exportJson))
  await page.getByText('Import complete: 1 created, 0 updated, 0 unchanged.').waitFor()
  assert(imports[0] === exportJson, 'The import API did not receive the selected export')
  // The page follows the shell's active team and offers no team select of
  // its own, so another team's replies are never on it.
  assert(await page.getByRole('combobox', { name: 'Team' }).count() === 0,
    'Saved replies grew a team select beside the shell\'s own')
  await page.goto(`${adminUrl}/comms/conversations/${fixture.ids.conversation}`, { waitUntil: 'domcontentloaded' })
  // At rest the composer is one line; its toolbar unfolds once it has focus.
  await assertSiteAgentCoverage(page, 'conversation-composer-rest')
  await page.getByRole('textbox', { name: 'Reply' }).click()
  await assertSiteAgentCoverage(page, 'conversation-composer-editing')
  await siteAgentClick(page, 'Saved replies')
  await assertSiteAgentCoverage(page, 'saved-reply-picker')
  // The picker button's accessible name includes its visible summary span.
  await siteAgentClick(page, 'Launch update A reviewed reply about launch dates.')
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="Reply"]')?.value
    .includes('We will share the launch date when it is confirmed.'))
  assert((await page.getByRole('textbox', { name: 'Reply' }).inputValue())
    .includes('We will share the launch date when it is confirmed.'),
  'The selected published Knowledge reply did not enter the composer')
  await shot(page, 'saved-reply-in-composer-desktop')
  // Saving what was written as a reply of its own is the picker's last row.
  await siteAgentClick(page, 'Saved replies')
  await assertSiteAgentCoverage(page, 'saved-reply-picker-with-draft')
  const saveDraft = page.getByRole('button', { name: 'Save what you wrote as a reply…', exact: true })
  await page.getByText('Tip: type / while writing to search these', { exact: true }).waitFor()
  assert(await saveDraft.isEnabled(), 'Save what you wrote is unavailable for an editable reply draft')
  await shot(page, 'saved-replies-picker-desktop')
  await siteAgentClick(page, 'Save what you wrote as a reply…')
  await page.getByText('Review and edit the reply for this team').waitFor()
  await assertSiteAgentCoverage(page, 'save-as-reply-dialog')
  assert((await page.locator('#saved-reply-body').inputValue())
    .includes('We will share the launch date when it is confirmed.'),
  'The staff response was not offered for review')
  // Required FormField labels include their visible, accessible `*` marker.
  await siteAgentFill(page, 'Reply title *', 'Approved launch guidance')
  await siteAgentFill(page, 'Reply *', 'Share the launch date after confirmation.')
  await shot(page, 'save-as-reply-draft-desktop')
  assert(errors.length === 0, `Desktop browser errors: ${errors.join('\n')}`)
  assert(fixture.shell.unhandled.length === 0, `Unexpected shell requests: ${JSON.stringify(fixture.shell.unhandled)}`)
  await siteAgentClick(page, 'Save draft')
  await page.waitForFunction(() => window.location.pathname.startsWith('/knowledge-base/spaces/'))
  assert(fixture.savedDrafts.length === 1, 'Reviewed reply did not create a Knowledge draft')
  assert(fixture.savedDrafts[0].body === 'Share the launch date after confirmation.',
    `Saved reply body differs from the reviewed text: ${JSON.stringify(fixture.savedDrafts[0])}`)
  assert(fixture.savedDrafts[0].labels.includes('comms-saved-reply'),
    'Saved reply draft is missing the canonical Knowledge label')
}

export const walkSavedRepliesPhone = async ({ adminUrl, errors, page, shot, consoleErrors }) => {
  await page.goto(`${adminUrl}/comms/saved-replies`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'Saved replies' }).waitFor()
  await waitForSavedReplyRow(page, 'phone', errors, consoleErrors)
  await shot(page, 'saved-replies-phone-320')
  assert(!await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    '320px Saved replies directory overflows horizontally')
}
