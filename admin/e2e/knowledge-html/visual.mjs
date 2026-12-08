import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { sampleHtml } from './sample.mjs'
import { chooseHtmlView, htmlCode, interactiveSwitch } from './workbench.mjs'

const root = resolve(import.meta.dirname, '..', '..', '..')
const port = process.env.NESSIE_ADMIN_PORT ?? '5465'
const shots = resolve(process.env.KNOWLEDGE_HTML_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'knowledge-html'))
const windows = process.platform === 'win32'
const fixture = `http://localhost:${port}/e2e/knowledge-html/index.html`
const running = async () => {
  try {
    const response = await fetch(fixture)
    return response.ok && (await response.text()).includes('fixture.tsx')
  } catch { return false }
}
// A dev server already on the port is used as it is and left running.
const server = await running() ? null : spawn(windows ? (process.env.ComSpec ?? 'cmd.exe') : 'pnpm',
  windows ? ['/d', '/s', '/c', 'pnpm.cmd --filter @nessie/admin dev'] : ['--filter', '@nessie/admin', 'dev'], {
    cwd: root,
    detached: !windows,
    env: { ...process.env, NESSIE_API_PORT: '5464', NESSIE_ADMIN_PORT: port },
    stdio: 'ignore',
    windowsHide: true,
})
let browser
try {
  const deadline = Date.now() + 60_000
  let ready = server === null
  while (!ready && Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error('Admin dev server stopped before becoming ready')
    ready = await running()
    if (!ready) await new Promise((done) => setTimeout(done, 250))
  }
  if (!ready) throw new Error('Admin dev server did not become ready')
  browser = await launchBrowser()
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/knowledge-base/pages/**/download', (route) => {
    const css = route.request().url().includes('css-version')
    const image = route.request().url().includes('image-version')
    return route.fulfill({
      status: 200,
      contentType: css ? 'text/css' : image ? 'image/svg+xml' : 'text/html',
      body: css
        ? 'h1 { color: rgb(20, 100, 30); background: url("../logo.svg") no-repeat 0 0 / 0 0; }'
        : image ? '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="green"/></svg>'
        : sampleHtml,
    })
  })
  await mkdir(shots, { recursive: true })
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
  const detail = page.frameLocator('[data-testid="html-file-detail"]')
  const prototype = page.frameLocator('[data-testid="interactive-html-preview"]').frameLocator('iframe')
  const saved = page.getByTestId('saved-html')
  /** Waits until the fixture has taken `count` saves. Nothing is saved by hand: typing rests, then saves. */
  const saves = (count) => page.waitForFunction((wanted) =>
    document.querySelector('[data-testid="saved-html"]')?.dataset.saves === String(wanted), count)
  /** Puts the caret at the end of the paragraph that holds `text`, before its closing tag. */
  const caretAfter = async (text) => {
    await page.locator('.cm-content').getByText(text).click()
    await page.keyboard.press('End')
    for (let step = 0; step < '</p>'.length; step += 1) await page.keyboard.press('ArrowLeft')
  }

  await page.goto(`${fixture}?baseline=1`, { waitUntil: 'domcontentloaded' })
  await page.locator('pre').waitFor()
  await shot('before')

  // Preview: the page with its linked stylesheet, and none of its scripts.
  await page.goto(fixture, { waitUntil: 'domcontentloaded' })
  await detail.locator('h1').waitFor({ timeout: 30_000 })
  assert.equal(await detail.locator('h1').evaluate((node) => getComputedStyle(node).color), 'rgb(20, 100, 30)')
  assert.match(await detail.locator('h1').evaluate((node) => getComputedStyle(node).backgroundImage), /^url\("blob:/)
  assert.equal(await page.locator('body').getAttribute('data-injected'), null)
  assert.equal(await page.getByText('Version 3', { exact: true }).count(), 1, 'a clean file names its version')
  await shot('preview')
  await page.getByRole('radio', { name: 'Phone' }).click()
  assert.equal(await page.getByTestId('html-file-detail').evaluate((node) => node.clientWidth), 388)
  await shot('preview-phone-width')
  await page.getByRole('radio', { name: 'Full width' }).click()

  await page.getByRole('button', { name: 'Preview HTML' }).click()
  await page.frameLocator('[data-testid="html-file-preview"]').locator('h1').waitFor()
  await page.getByRole('dialog').getByRole('button', { name: /Close/ }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })

  // Editing text on the page: no code, it saves by itself, and the scripts and stylesheet link survive.
  assert.equal(await page.getByRole('button', { name: 'Save version' }).count(), 0, 'there is nothing to save by hand')
  await page.getByRole('button', { name: 'Edit text' }).click()
  await page.getByText('Click any text on the page to change it.').waitFor()
  await detail.locator('p').fill('Edited visually')
  await saves(1)
  await page.getByText('Saved', { exact: true }).waitFor()
  await shot('edit-text')
  assert.match(await saved.textContent(), /assets\/report\.css/)
  assert.match(await saved.textContent(), /Edited visually/)
  assert.match(await saved.textContent(), /onclick="counter\(\)"/)
  assert.match(await saved.textContent(), /function counter\(\)/)
  assert.equal(await saved.textContent(), sampleHtml.replace('Original text', 'Edited visually'),
    'a page edit changes the edited text and leaves every other byte of the file as written')
  await detail.getByText('Edited visually').waitFor()

  // Code: a real editor, holding what the page edit just saved.
  await chooseHtmlView(page, 'code')
  await htmlCode(page).waitFor()
  await page.locator('.cm-lineNumbers').waitFor()
  assert.ok(await page.locator('.cm-content span[class]').count() > 10, 'the source is syntax coloured')
  await page.locator('.cm-content').getByText('Edited visually').waitFor()
  assert.equal(await page.getByTestId('html-file-detail').count(), 0, 'Code shows the editor alone')
  await shot('code')

  // Side by side: the page follows the typing, and keeps its place.
  await chooseHtmlView(page, 'split')
  await detail.getByText('Edited visually').waitFor()
  await caretAfter('Edited visually')
  await page.keyboard.type(' Typed in code.')
  await detail.getByText('Edited visually Typed in code.').waitFor()
  await saves(2)
  assert.match(await saved.textContent(), /Edited visually Typed in code\./)
  await shot('side-by-side')

  // Interactive: the same draft, now with its scripts running in the sealed frame.
  await interactiveSwitch(page).click()
  await prototype.getByRole('button', { name: 'Count' }).click()
  await prototype.getByRole('button', { name: '1' }).waitFor()
  await page.getByText('Styles and pictures kept in other files are not shown while this is on.').waitFor()
  assert.equal(await prototype.locator('body').evaluate(() => window.origin), 'null')
  assert.equal(await page.locator('body').getAttribute('data-injected'), null)
  await shot('interactive')
  await interactiveSwitch(page).click()

  // Ctrl+S saves at once, without waiting for the typing to rest; every save of a sitting is one version.
  await caretAfter('Typed in code.')
  await page.keyboard.type(' Saved at once.')
  await page.keyboard.press('ControlOrMeta+s')
  await saves(3)
  assert.match(await saved.textContent(), /Typed in code\. Saved at once\./)
  await page.getByText('Version 4', { exact: true }).waitFor()
  assert.equal(await saved.getAttribute('data-seals'), '0', 'the sitting stays open while the file is')
  // Undo takes back the person's own typing, and that saves too.
  await page.keyboard.press('ControlOrMeta+z')
  await saves(4)
  assert.doesNotMatch(await saved.textContent(), /Saved at once/)

  // Find lives in the editor, in the reader's language.
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+f')
  await page.getByPlaceholder('Find', { exact: true }).pressSequentially('card')
  await page.locator('.cm-searchMatch').first().waitFor()
  await shot('find')
  await page.keyboard.press('Escape')

  // Leaving the file closes the sitting: the next change starts a version of its own.
  await page.getByRole('button', { name: 'Close file' }).click()
  await page.waitForFunction(() => document.querySelector('[data-testid="saved-html"]')?.dataset.seals === '1')
  assert.equal(await saved.getAttribute('data-saves'), '5', 'closing sends one last save that seals the version')

  // Someone who may only read sees the same views, and no way to change the file.
  await page.goto(`${fixture}?readonly=1&htmlView=split`, { waitUntil: 'domcontentloaded' })
  await htmlCode(page).waitFor()
  await detail.locator('h1').waitFor()
  await page.locator('.cm-content').click()
  await page.keyboard.type('x')
  await page.waitForTimeout(1_500)
  assert.equal(await saved.getAttribute('data-saves'), '0', 'a reader’s keystrokes change nothing')
  assert.equal(await page.getByRole('button', { name: 'Edit text' }).count(), 0)

  // A phone: the same three views, the panes stacked.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(fixture, { waitUntil: 'domcontentloaded' })
  await detail.locator('h1').waitFor()
  await shot('phone-preview')
  await chooseHtmlView(page, 'code')
  await htmlCode(page).waitFor()
  await shot('phone-code')
  await chooseHtmlView(page, 'split')
  await detail.locator('h1').waitFor()
  const [code, preview] = await Promise.all([
    page.locator('.html-code-editor').boundingBox(), page.locator('.html-preview-stage').boundingBox(),
  ])
  assert.ok(code.y + code.height <= preview.y + 1, 'a narrow workbench stacks the code above the page')
  await shot('phone-side-by-side')
  // The one error allowed is the uploaded script failing to reach Nessie from the sealed frame.
  assert.ok(errors.length > 0 && errors.every((message) => message.includes('Blocked a frame with origin "null"')),
    `unexpected page errors: ${errors.join(' | ')}`)
  console.log(`knowledge-html visual fixture: passed (screenshots in ${shots})`)
} finally {
  await browser?.close()
  if (server && server.exitCode === null && server.pid) {
    if (windows) {
      await new Promise((done) => spawn('taskkill', ['/pid', String(server.pid), '/t', '/f'], { stdio: 'ignore' }).once('exit', done))
    } else {
      try { process.kill(-server.pid, 'SIGTERM') } catch { server.kill('SIGTERM') }
    }
  }
}
