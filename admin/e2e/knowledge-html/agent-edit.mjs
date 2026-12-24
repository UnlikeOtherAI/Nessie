import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chooseHtmlView, htmlCode } from './workbench.mjs'

const HEADING = 'Quarterly report'
const WIDE = { width: 1720, height: 940 }

const latestVersion = async (call, html) => (await call(`/api/v1/knowledge/pages/${html.id}`)).latestVersion
const versionAfter = async (call, html, before, timeoutMs, what) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const latest = await latestVersion(call, html)
    if (latest.id !== before.id) return latest
    assert.ok(Date.now() < deadline, what)
    await new Promise((done) => setTimeout(done, 1_000))
  }
}

/**
 * The designer's chat stands to the left of the file in a wide window, and
 * turning to it saves what the person just typed at once. Needs no model.
 */
export const verifyChatBesideFile = async ({ call, html, page, shots }) => {
  await page.setViewportSize(WIDE)
  const chat = page.getByTestId('design-conversation')
  await chat.getByText(/Your chat is private/).waitFor({ timeout: 180_000 })
  assert.equal(await page.getByTestId('html-studio').getAttribute('data-chat'), 'beside')
  const edges = await page.evaluate(() => ({
    chat: document.querySelector('.html-studio-chat').getBoundingClientRect().right,
    file: document.querySelector('.html-studio-main').getBoundingClientRect().left,
  }))
  assert.ok(edges.chat <= edges.file + 1, 'the chat is to the left of the file')
  // The file's screen has one title and one Back; the chat adds neither, and takes a slim column.
  assert.equal(await chat.getByRole('button', { name: /back/i }).count(), 0, 'the chat has no Back of its own')
  assert.equal(await chat.getByRole('heading').count(), 0, 'and no title of its own')
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect()
    return { bar: box('.html-workbench-bar').height, chat: box('.html-studio-chat').width,
      frame: box('.html-preview-frame'), page: box('.html-workbench-page'), studio: box('.html-studio'),
      body: document.querySelector('.html-studio').closest('.admin-page-body').getBoundingClientRect() }
  })
  assert.ok(layout.bar < 56, `the bar is one row (${layout.bar}px)`)
  assert.ok(layout.chat <= 340, `the chat starts slim (${layout.chat}px)`)
  assert.ok(Math.abs(layout.frame.width - layout.page.width) < 1, 'the page fills its pane edge to edge')
  assert.ok(Math.abs(layout.studio.height - layout.body.height) < 2, 'the file takes the whole height of the pane')

  // Chat in the bar puts it away and brings it back, and the file takes the room.
  const toggle = page.getByTestId('html-chat-toggle')
  await toggle.click()
  await chat.waitFor({ state: 'detached' })
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  await toggle.click()
  await chat.getByText(/Your chat is private/).waitFor()

  // What was just typed is saved as the person puts the cursor in the message box, without waiting for a rest.
  const before = await latestVersion(call, html)
  await chooseHtmlView(page, 'split')
  await htmlCode(page).click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('<!-- checked by hand -->')
  await chat.getByRole('textbox').last().click()
  const saved = await versionAfter(call, html, before, 30_000, 'turning to the chat saved nothing')
  assert.equal(saved.authorType, 'user')
  await page.waitForFunction(() => !document.querySelector('[data-nessie-document-editing]'))
  await page.screenshot({ path: join(shots, 'pane-chat-beside.png') })
}

/**
 * Pointing at a part of the page without a mouse: the arrows go from part to
 * part and say what each is, Enter chooses, and Escape gives the focus back.
 */
export const verifyKeyboardPointing = async ({ page }) => {
  await chooseHtmlView(page, 'preview')
  const point = page.getByTestId('html-point')
  const layer = page.getByTestId('html-pick-layer')
  await point.focus()
  await page.keyboard.press('Enter')
  await layer.waitFor()
  await page.keyboard.press('Escape')
  await layer.waitFor({ state: 'detached' })
  assert.equal(await point.evaluate((node) => node === document.activeElement), true, 'the focus is back on Point & ask')
  await page.keyboard.press('Enter')
  const said = layer.getByRole('status')
  for (let step = 0; step < 12 && !(await said.textContent()).startsWith('Heading'); step += 1) {
    await page.keyboard.press('ArrowDown')
  }
  const heading = await said.textContent()
  assert.match(heading, /^Heading: “.+”$/)
  await page.keyboard.press('Enter')
  const chat = page.getByTestId('design-conversation')
  await chat.getByText(heading).waitFor()
  await chat.getByRole('button', { name: `Remove ${heading}` }).click()
}

/**
 * Asks the designer for one visible change and waits for the version it
 * saves. It needs a model that really answers, so it runs only when
 * `NESSIE_MODEL_BASE_URL` names an OpenAI-compatible endpoint (and
 * `NESSIE_MODEL_NAME` its model). A local model can take minutes.
 */
export const verifyAgentEdit = async ({ call, download, html, page, shots }) => {
  const before = await latestVersion(call, html)
  const original = await download(before.id)
  const chat = page.getByTestId('design-conversation')
  // The workbench that is open now must still be the one showing the designer's version.
  await page.getByTestId('html-workbench').evaluate((node) => { node.dataset.opened = 'once' })
  // The page says it is being written while it is. The person's own designer speaks in the chat, not in the bar too.
  await page.evaluate(() => {
    const seen = { editing: '', tile: false, writing: false }
    window.designerSeen = seen
    new MutationObserver(() => {
      seen.tile ||= Boolean(document.querySelector('[data-testid="collab-presence-tile"]'))
      seen.writing ||= Boolean(document.querySelector('[data-testid="html-writing"]'))
      seen.editing ||= document.querySelector('[data-testid="html-editing-marker"]')?.textContent ?? ''
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const composer = chat.getByRole('textbox').last()
  await composer.fill(`Change the page's main heading to "${HEADING}". Change nothing else.`)
  await composer.press('Enter')

  const timeout = Number(process.env.KNOWLEDGE_HTML_AGENT_TIMEOUT_MS ?? 600_000)
  const latest = await versionAfter(call, html, before, timeout, 'the designer saved no version in time')
  const bytes = await download(latest.id)
  assert.equal(latest.authorType, 'agent', 'the version is the designer’s')
  assert.match(bytes, new RegExp(`<h1>${HEADING}</h1>`), 'the heading is what was asked for')
  // Everything the request did not name is byte for byte what it was.
  const kept = (text) => text.replace(/<h1>[^<]*<\/h1>/, '<h1></h1>')
  assert.equal(kept(bytes), kept(original), 'nothing else in the file changed')

  // The open file moves to that version in place: no reload, same workbench, same chat.
  const detail = page.frameLocator('[data-testid="html-file-detail"]')
  await detail.getByRole('heading', { name: HEADING }).waitFor({ timeout: 60_000 })
  assert.equal(await page.getByTestId('html-workbench').getAttribute('data-opened'), 'once')
  assert.match(await page.locator('.cm-content').innerText(), new RegExp(HEADING), 'the code shows it too')
  const seen = await page.evaluate(() => window.designerSeen)
  assert.deepEqual(seen, { editing: '', tile: false, writing: true })
  // The designer says what it did, in the same conversation, without a reload.
  try {
    await chat.getByText(new RegExp(HEADING)).nth(1).waitFor({ timeout: 120_000 })
  } catch (error) {
    await page.screenshot({ path: join(shots, 'pane-agent-reply-missing.png') })
    console.error('chat after the save:', JSON.stringify((await chat.innerText()).slice(0, 800)),
      'message box:', await chat.getByRole('textbox').last().getAttribute('placeholder'))
    throw error
  }
  const overflow = await page.evaluate(() => {
    // The body clips; the column itself lets its resize control overhang the edge.
    const column = document.querySelector('.html-studio-chat-body')
    return column.scrollWidth - column.clientWidth
  })
  assert.ok(overflow <= 1, 'the conversation stays inside its column')
  await page.screenshot({ path: join(shots, 'pane-agent-edit.png') })

  // Undo takes the designer's change back, and Redo makes it again.
  const heading = detail.locator('h1')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await heading.filter({ hasNotText: HEADING }).waitFor({ timeout: 30_000 })
  assert.equal(await download((await latestVersion(call, html)).id), original)
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await heading.filter({ hasText: HEADING }).waitFor({ timeout: 30_000 })
  console.log(`knowledge-html e2e: the designer saved version ${latest.versionNumber}`)
}

/** On a phone the chat opens over the file when asked for, and Back returns to the file as it was. */
export const verifyChatOnPhone = async ({ page, shots }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const studio = page.getByTestId('html-studio')
  await page.waitForFunction(() => document.querySelector('[data-testid="html-studio"]')?.dataset.chat === 'off')
  const toggle = page.getByTestId('html-chat-toggle')
  await toggle.scrollIntoViewIfNeeded()
  await page.screenshot({ path: join(shots, 'pane-phone.png') })
  await toggle.click()
  const chat = page.getByTestId('design-conversation')
  await chat.getByRole('textbox').last().waitFor({ timeout: 60_000 })
  assert.equal(await studio.getAttribute('data-chat'), 'cover')
  assert.equal(await page.getByTestId('html-workbench').isVisible(), false, 'the chat covers the file')
  assert.equal(await page.getByTestId('html-workbench').count(), 1, 'and the file stays mounted under it')
  await page.screenshot({ path: join(shots, 'pane-chat-phone.png') })
  await page.getByRole('button', { name: 'Back to page' }).click()
  await chat.waitFor({ state: 'detached' })
  assert.equal(await page.getByTestId('html-workbench').isVisible(), true)
  await page.setViewportSize(WIDE)
}
