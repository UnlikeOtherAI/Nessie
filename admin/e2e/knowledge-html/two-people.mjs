import assert from 'node:assert/strict'
import { join } from 'node:path'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
import { addColleagues, call, signIn, uploadFileNode } from '../spreadsheets/lib/seed.mjs'
import { chooseHtmlView, htmlCode, readHtmlDraft, replacePreviewLine } from './workbench.mjs'

// Two colleagues in one HTML file: each sees the other in the presence strip,
// sees who is editing, and sees the other's saved changes arrive in place.
// Two changes made at once to different parts of the file are both kept.

const PEOPLE = [
  { displayName: 'Dana Rivera', email: 'html-pair-dana@example.com', password: 'html-pair-dana-pw' },
  { displayName: 'Alex Chen', email: 'html-pair-alex@example.com', password: 'html-pair-alex-pw' },
]
const FILE = '<!DOCTYPE html>\n<html><head><title>Launch</title></head>\n<body>\n<h1>Launch plan</h1>\n'
  + '<p>Owner: nobody yet</p>\n<p>Date: to be agreed</p>\n</body></html>\n'

const open = async (browser, person, spaceId, pageId) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addInitScript((token) => {
    if (window === window.top) localStorage.setItem('nessie.admin.token', token)
  }, person.token)
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?pageId=${pageId}&htmlView=split`,
    { waitUntil: 'commit' })
  await page.frameLocator('[data-testid="html-file-detail"]').locator('h1').waitFor({ timeout: 180_000 })
  await htmlCode(page).waitFor()
  return { context, page }
}

/** Puts the caret straight after `text` in the code. */
const caretAfter = async (page, text) => {
  await page.locator('.cm-content').getByText(text).click()
  await page.keyboard.press('End')
  for (let step = 0; step < '</p>'.length; step += 1) await page.keyboard.press('ArrowLeft')
}

export const verifyTwoPeople = async ({ browser, ownerToken, projectId, shots, spaceId }) => {
  const me = await call('/api/auth/me', { token: ownerToken })
  const added = await addColleagues({ organizationId: me.context.organizationId, people: PEOPLE, projectId })
  const [dana, alex] = await Promise.all(added.map(async (person) => ({ ...person, token: await signIn(person) })))
  const file = await uploadFileNode({ bytes: FILE, filename: 'launch.html', mime: 'text/html', spaceId,
    token: ownerToken })
  const latest = () => readHtmlDraft(API_URL, file.id, ownerToken, async () =>
    (await call(`/api/v1/knowledge/pages/${file.id}`, { token: ownerToken })).latestVersion)
  const savedWhen = async (test, what) => {
    let last
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const current = last = await latest()
      if (test(current.text)) return current
      await new Promise((done) => setTimeout(done, 250))
    }
    throw new Error(`never saved: ${what}; the newest version reads ${JSON.stringify(last?.text)}`)
  }

  const danas = await open(browser, dana, spaceId, file.id)
  const alexs = await open(browser, alex, spaceId, file.id)
  try {
    // Each sees the other in the strip.
    const tile = (view, name) => view.page.locator(`[data-testid="collab-presence-tile"][aria-label^="${name}"]`)
    await tile(danas, 'Alex Chen').waitFor()
    await tile(alexs, 'Dana Rivera').waitFor()
    const workbench = alexs.page.getByTestId('html-workbench')
    await workbench.evaluate((node) => { node.dataset.opened = 'once' })

    // Dana types in the code: Alex sees who is editing, then her words in his code and on his page.
    await caretAfter(danas.page, 'nobody yet')
    await danas.page.keyboard.type(' - Dana', { delay: 30 })
    await alexs.page.getByTestId('html-editing-marker').getByText('Dana Rivera is editing').waitFor()
    const first = await savedWhen((text) => text.includes('Owner: nobody yet - Dana'), 'Dana’s typing')
    await alexs.page.frameLocator('[data-testid="html-file-detail"]').getByText('Owner: nobody yet - Dana').waitFor()
    await alexs.page.locator('.cm-content').getByText('Owner: nobody yet - Dana').waitFor()
    await alexs.page.screenshot({ path: join(shots, 'pane-two-people.png') })
    assert.equal(await workbench.getAttribute('data-opened'), 'once', 'her change arrived without a reload')

    // More typing in the same sitting stays one version.
    await danas.page.keyboard.type(' and Sam', { delay: 30 })
    const second = await savedWhen((text) => text.includes('Dana and Sam'), 'Dana’s second burst')
    assert.equal(second.id, first.id)
    assert.ok(second.draftRevision > first.draftRevision)
    assert.equal(second.versionNumber, first.versionNumber, 'one sitting is one version')

    // Both type at once, in different places: both changes are kept, on the server and on both screens.
    await caretAfter(alexs.page, 'to be agreed')
    await Promise.all([
      alexs.page.keyboard.type(' (Friday)', { delay: 20 }),
      danas.page.keyboard.type(', with Lee', { delay: 20 }),
    ])
    await savedWhen((text) => text.includes('to be agreed (Friday)') && text.includes('Dana and Sam, with Lee'),
      'both people’s changes at once')
    for (const view of [danas, alexs]) {
      const page = view.page.frameLocator('[data-testid="html-file-detail"]')
      await page.getByText('Date: to be agreed (Friday)').waitFor()
      await page.getByText('Owner: nobody yet - Dana and Sam, with Lee').waitFor()
    }

    // Alex holds the preview while Dana updates the same paragraph elsewhere.
    await alexs.page.getByRole('button', { name: 'Edit text', exact: true }).click()
    const heldPreview = alexs.page.frameLocator('[data-testid="html-file-detail"]')
    await heldPreview.getByText('Date: to be agreed (Friday)').waitFor()
    await caretAfter(danas.page, 'to be agreed (Friday)')
    for (let step = 0; step < 'Friday)'.length; step += 1) await danas.page.keyboard.press('ArrowLeft')
    await danas.page.keyboard.type('tentative ', { delay: 20 })
    await savedWhen(text => text.includes('to be agreed (tentative Friday)'), 'Dana’s overlapping save')
    const paragraph = heldPreview.locator('body[contenteditable=true] p')
      .filter({ hasText: /^Date: to be agreed \(Friday\)$/ })
    await replacePreviewLine(alexs.page, paragraph, 'Alex proposes Thursday')
    const retained = alexs.page.getByRole('textbox', { name: 'Edit text', exact: true })
    await retained.waitFor()
    assert.match(await retained.inputValue(), /Alex proposes Thursday/)
    await chooseHtmlView(alexs.page, 'code')
    await alexs.page.locator('.cm-content').getByText('Date: to be agreed (tentative Friday)').waitFor()
    assert.match((await latest()).text, /to be agreed \(tentative Friday\)/)
    assert.doesNotMatch((await latest()).text, /Alex proposes Thursday/)
    const date = 'Date: to be agreed (tentative Friday)'
    const retry = workbench.getByRole('button', { name: 'Retry', exact: true })
    await replacePreviewLine(alexs.page, alexs.page.locator('.cm-line').getByText(date), '<p>Alex proposes Sunday</p>')
    await retry.waitFor()
    await replacePreviewLine(danas.page, danas.page.locator('.cm-line').getByText(date),
      '<p>Date: confirmed Monday</p>')
    await savedWhen(text => text.includes('Date: confirmed Monday'), 'the third edit')
    await alexs.page.locator('.cm-content').getByText('Date: confirmed Monday').waitFor()
    await retry.waitFor({ state: 'hidden' })
    const oldCode = workbench.getByRole('textbox', { name: 'Updated by someone else just now', exact: true })
    assert.match(await oldCode.inputValue(), /Alex proposes Sunday/)
    assert.match(await retained.inputValue(), /Alex proposes Thursday/)
    assert.doesNotMatch((await latest()).text, /Alex proposes/)
    await replacePreviewLine(alexs.page, alexs.page.locator('.cm-line').getByText('Date: confirmed Monday'),
      '<p>Date: confirmed Monday with Alex</p>')
    await retry.click()
    await savedWhen(text => text.includes('Date: confirmed Monday with Alex'), 'fresh reconciliation')
    console.log('knowledge-html e2e: a third edit required fresh reconciliation and kept both earlier texts')

    // Keep Alex's first request in flight while Dana saves an overlapping Code edit.
    const routePath = `**/api/v1/knowledge/pages/${file.id}/file-version`
    let resume
    const gate = new Promise(resolve => { resume = resolve })
    const holdSave = async route => {
      if (route.request().method() === 'POST') await gate
      await route.continue()
    }
    await alexs.page.route(routePath, holdSave)
    try {
      await danas.page.locator('.cm-content').getByText('Date: confirmed Monday with Alex').waitFor()
      const request = alexs.page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('/file-version'))
      await replacePreviewLine(alexs.page, alexs.page.locator('.cm-line').getByText('Date: confirmed Monday with Alex'),
        '<p>Date: Alex suggests Tuesday</p>')
      await request
      await replacePreviewLine(danas.page, danas.page.locator('.cm-line').getByText('Date: confirmed Monday with Alex'),
        '<p>Date: Dana confirms Wednesday</p>')
      const remoteCode = await savedWhen(text => text.includes('Dana confirms Wednesday'), 'the overlapping Code save')
      const heldCode = workbench.getByRole('textbox', { name: 'Code', exact: true })
      await heldCode.waitFor()
      assert.match(await heldCode.inputValue(), /Alex suggests Tuesday/)
      const refusal = alexs.page.waitForResponse(res => res.request().method() === 'POST'
        && res.url().endsWith('/file-version') && res.status() === 409)
      resume()
      await refusal
      await alexs.page.unroute(routePath, holdSave)
      await replacePreviewLine(alexs.page, alexs.page.locator('.cm-line').getByText('Date: Dana confirms Wednesday'),
        '<p>Date: Dana and Alex confirm Wednesday</p>')
      await retry.waitFor()
      await new Promise(resolve => setTimeout(resolve, 1_100))
      assert.equal((await latest()).draftRevision, remoteCode.draftRevision, 'typing did not resume autosave')
      await retry.click()
      await savedWhen(text => text.includes('Dana and Alex confirm Wednesday'), 'explicit Code reconciliation')
      await heldCode.waitFor({ state: 'hidden' })
    } finally {
      resume()
      await alexs.page.unroute(routePath, holdSave)
    }

    // Dana leaves the code: she is no longer named as editing.
    await danas.page.getByTestId('html-view-preview').click()
    await alexs.page.getByText('Dana Rivera is editing').waitFor({ state: 'detached' })
    console.log('knowledge-html e2e: two people edited one file at once and kept both changes')
  } finally {
    await danas.context.close()
    await alexs.context.close()
  }
}
