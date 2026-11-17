import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createMailFixtures } from './fixtures.mjs'
import { adminUrl, startAdmin, warmAdmin } from './servers.mjs'
import { pngOf } from '../comms/attachment-fixtures.mjs'
import { replyAllJourneys } from './reply-all.mjs'
import { replyEditJourneys } from './reply-edit.mjs'

const artifacts = resolve(process.env.NESSIE_MAIL_READER_ARTIFACTS_DIR || 'e2e/screenshots/mail-reader')
const picture = pngOf(480, 320, [46, 94, 140])
const textFile = Buffer.from('<script>window.evil = true</script>\nA plain text attachment.\n')

// A complete one-page PDF exercises the actual PDF renderer, not an error UI.
const pdf = () => {
  const content = 'BT /F1 24 Tf 40 100 Td (Email attachment preview) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ]
  let file = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => { offsets.push(file.length); file += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const start = file.length
  file += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  return Buffer.from(file + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
}
const files = [
  { filename: 'launch-photo.png', contentType: 'image/png', bytes: picture },
  { filename: 'launch-plan.pdf', contentType: 'application/pdf', bytes: pdf() },
  { filename: 'notes.html', contentType: 'text/html', bytes: textFile },
]

const html = '<style type="text/x-nessie-email">.sender-brand{background-color:#24385f;color:white;padding:20px} '
  + '@media screen and (max-width:500px){.sender-brand{padding:10px}}</style>'
  + '<h2 class="sender-brand">Launch plan</h2><p>Hello <strong>Casey</strong>,</p>'
  + '<p>Here is the <a href="https://example.test/launch" target="_blank" rel="noopener noreferrer nofollow">launch document</a>.</p>'
  + '<ul><li>Review the proposal</li><li>Choose a launch date</li></ul>'
  + '<table><thead><tr><th>Item</th><th>Owner</th></tr></thead><tbody><tr><td>Design</td><td>Casey</td></tr></tbody></table>'
  + '<blockquote>The original message remains easy to read.</blockquote>'
  + '<img alt="Remote logo" data-blocked-src="https://tracker.example/pixel.png">'

const fixtureFor = (source) => {
  const base = createMailFixtures()
  let imageAvailable = false
  let readAttempts = 0
  let listReads = 0
  const accountId = source === 'gmail' ? 'gmail-1' : 'mailbox-1'
  const message = (threadId) => ({
    attachments: files.map((file, index) => ({ filename: file.filename, contentType: file.contentType,
      sizeBytes: file.bytes.length,
      downloadPath: `/api/mail/accounts/${source}/${accountId}/threads/${threadId}/messages/message-1/attachments/${index}`,
    })),
    blockedRemoteContent: threadId === 'thread-1', body: threadId === 'thread-1' ? html
      : 'Hi Casey,\n\nPlease review https://example.test/launch_(final).\nEmail hello@example.test with questions.\n\n  Thank you,\n  Alex',
    bodyFormat: threadId === 'thread-1' ? 'html' : 'text', cc: [], from: 'Casey <casey@acme.example>',
    id: 'message-1', inReplyTo: null, messageId: null, receivedAt: '2026-10-13T09:00:00Z',
    subject: threadId === 'thread-1' ? 'Launch checklist' : 'Budget', threadId, to: ['alex@example.com'],
  })
  return { ...base, accountId, readAttempts: () => readAttempts,
    recoverImageRead: () => { imageAvailable = true }, respond: async (route, request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname.endsWith('/threads') && ++listReads === 1) {
      // Direct opens can finish before the initial mailbox list arrives.
      await new Promise((done) => setTimeout(done, 700))
    }
    if (url.pathname.endsWith('/threads/thread-1/read')) {
      readAttempts += 1
      if (readAttempts === 1) return route.fulfill({ status: 502, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'PROVIDER_FAILED', message: 'Unavailable' } }) })
      return base.respond(route, request)
    }
    const attachment = url.pathname.match(/\/messages\/message-1\/attachments\/(\d+)$/)
    if (attachment) {
      const file = files[Number(attachment[1])]
      if (Number(attachment[1]) === 0 && !imageAvailable) {
        return route.fulfill({ status: 503, body: 'Temporary provider failure' })
      }
      return route.fulfill({ body: file.bytes, contentType: file.contentType,
        headers: { 'cache-control': 'private, no-store' } })
    }
    const thread = url.pathname.match(/\/threads\/(thread-[12])$/)
    if (thread && request.method() === 'GET') return route.fulfill({ contentType: 'application/json',
      body: JSON.stringify({ data: {
        id: thread[1], earlierMessagesMayExist: false, messages: [message(thread[1])],
      } }) })
    return base.respond(route, request)
  } }
}

await mkdir(artifacts, { recursive: true })
const server = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { executablePath: process.env.CHROMIUM_PATH || undefined, headless: true }))
try {
  await warmAdmin(browser, '/mail')
  if (!process.argv.includes('--reply-all-only')) for (const source of ['gmail', 'mailbox']) for (const width of [1280, 390]) {
    const fixture = fixtureFor(source)
    const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true })
    await context.addInitScript(() => {
      localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
      class QuietWebSocket extends EventTarget { static OPEN = 1; readyState = 1; send() {} close() {} }
      window.WebSocket = QuietWebSocket
    })
    await context.route('**/api/**', fixture.respond)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    try {
      const readCompleted = page.waitForResponse((response) => response.request().method() === 'POST'
        && new URL(response.url()).pathname.endsWith('/read') && response.status() === 200)
      await page.goto(`${adminUrl}/mail/${source}/${fixture.accountId}/threads/thread-1`, { waitUntil: 'domcontentloaded' })
      const frame = page.locator('.email-html-frame')
      const body = page.frameLocator('.email-html-frame').locator('#nessie-email-content')
      await body.getByRole('heading', { name: 'Launch plan' }).waitFor()
      if (width === 1280) await page.locator('#mailbox-thread-thread-1').waitFor({ state: 'visible' })
      await page.waitForFunction(() => !document.querySelector('#mailbox-thread-thread-1')?.textContent.includes('Unread'))
      await readCompleted
      assert.equal(fixture.readAttempts(), 2, 'a temporary first-open failure required a second tap')
      assert.equal(await page.getByRole('alert').count(), 0)
      const formatting = await body.evaluate((element) => ({
        link: getComputedStyle(element.querySelector('a')).textDecorationLine,
        list: getComputedStyle(element.querySelector('ul')).listStyleType,
        heading: Number.parseFloat(getComputedStyle(element.querySelector('h2')).fontSize),
        text: Number.parseFloat(getComputedStyle(element).fontSize),
        paragraph: Number.parseFloat(getComputedStyle(element.querySelector('p')).marginBottom),
      }))
      assert.equal(formatting.link, 'underline')
      assert.equal(formatting.list, 'disc')
      assert.ok(formatting.heading > formatting.text && formatting.paragraph > 0)
      assert.equal(await body.locator('td').first().evaluate((element) => getComputedStyle(element).borderTopWidth), '0px')
      assert.equal(await body.locator('h2').evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(36, 56, 95)')
      assert.equal(await frame.getAttribute('sandbox'), 'allow-same-origin allow-popups allow-popups-to-escape-sandbox')
      const imageRequests = []
      await context.route('https://tracker.example/**', async (route) => {
        imageRequests.push(route.request().url())
        await route.fulfill({ body: picture, contentType: 'image/png' })
      })
      assert.equal(await body.locator('img').getAttribute('src'), null, 'remote image fetched without the reader asking')
      assert.equal(await body.locator('img').evaluate((element) => getComputedStyle(element).display), 'none')
      const loadImages = page.getByRole('button', { name: 'Load images', exact: true })
      assert.ok(await loadImages.evaluate((element) => element.getBoundingClientRect().height) >= 44)
      const fileButton = page.getByRole('button', { name: 'View launch-photo.png', exact: true })
      assert.ok(await fileButton.evaluate((element) => element.getBoundingClientRect().height) >= 44)
      await page.screenshot({ path: resolve(artifacts, `${source}-${width}-html.png`), fullPage: true })
      assert.equal(imageRequests.length, 0)
      const beforeImageHeight = await frame.evaluate((element) => element.clientHeight)
      await loadImages.click()
      await body.locator('img').evaluate((image) => new Promise((resolve) => {
        if (image.complete) resolve()
        else image.addEventListener('load', resolve, { once: true })
      }))
      await page.waitForFunction((before) => document.querySelector('.email-html-frame').clientHeight > before, beforeImageHeight)
      assert.equal(imageRequests.length, 1)
      assert.equal(await body.evaluate((element) => getComputedStyle(element.ownerDocument.documentElement).overflowY), 'hidden')
      assert.equal(await frame.evaluate((element) => {
        const content = element.contentDocument.getElementById('nessie-email-content')
        return content.getBoundingClientRect().bottom <= element.clientHeight + 1
      }), true, 'email content was clipped by its frame')

      await page.getByRole('button', { name: 'View launch-photo.png', exact: true }).click()
      const viewer = page.getByTestId('attachment-viewer')
      await viewer.getByText('Preview unavailable.', { exact: false }).waitFor()
      fixture.recoverImageRead()
      await viewer.getByRole('button', { name: 'Retry', exact: true }).click()
      await viewer.getByRole('img', { name: 'launch-photo.png' }).waitFor()
      await page.waitForFunction(() => document.querySelector('[data-testid="attachment-viewer"] img')?.naturalWidth === 480)
      await page.screenshot({ path: resolve(artifacts, `${source}-${width}-image.png`), fullPage: true })
      await page.getByRole('button', { name: 'Close preview', exact: true }).click()
      await page.getByRole('button', { name: 'View launch-plan.pdf', exact: true }).click()
      await viewer.locator('canvas').waitFor()
      await page.screenshot({ path: resolve(artifacts, `${source}-${width}-pdf.png`), fullPage: true })
      await page.getByRole('button', { name: 'Close preview', exact: true }).click()
      await page.getByRole('button', { name: 'View notes.html', exact: true }).click()
      await viewer.getByText('<script>window.evil = true</script>', { exact: false }).waitFor()
      assert.equal(await viewer.locator('script').count(), 0, 'HTML attachment executed instead of displaying as text')
      await page.getByRole('button', { name: 'Close preview', exact: true }).click()
      for (const file of files) {
        await page.getByRole('button', { name: `View ${file.filename}`, exact: true }).click()
        const completed = page.waitForEvent('download')
        await page.getByRole('button', { name: `Download ${file.filename}`, exact: true }).click()
        const download = await completed
        assert.equal(download.suggestedFilename(), file.filename)
        assert.deepEqual(await readFile(await download.path()), file.bytes)
        await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
      }
      await page.goto(`${adminUrl}/mail/${source}/${fixture.accountId}/threads/thread-2`, { waitUntil: 'domcontentloaded' })
      const plain = page.locator('.email-body-text').last()
      await plain.getByRole('link', { name: 'https://example.test/launch_(final)' }).waitFor()
      assert.equal(await plain.getByRole('link', { name: 'hello@example.test' }).getAttribute('href'), 'mailto:hello@example.test')
      assert.equal(await plain.evaluate((element) => getComputedStyle(element).whiteSpace), 'pre-wrap')
      await page.screenshot({ path: resolve(artifacts, `${source}-${width}-text.png`), fullPage: true })
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled, [])
      console.log(`PASS ${source} ${width}: HTML, plain links, image/PDF/text previews and exact download bytes`)
    } finally { await context.close() }
  }
  await replyAllJourneys(browser, adminUrl, artifacts)
  await replyEditJourneys(browser, adminUrl, artifacts)
  console.log(`Evidence: ${artifacts}`)
} finally { await browser.close(); await server.stop() }
