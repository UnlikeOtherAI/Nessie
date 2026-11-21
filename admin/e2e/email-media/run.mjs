import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_PORT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(process.env.EMAIL_MEDIA_SHOTS_DIR ?? resolve(tmpdir(), 'nessie/email-media'))
const origin = `http://localhost:${ADMIN_PORT}`
const admin = await startAdmin({ reuseExisting: false, env: { NESSIE_EMAIL_MEDIA_E2E_FIXTURE: '1' } })
let browser

const go = (tab, state) => tab.goto(`${origin}/e2e/email-media/index.html?state=${state}`, { timeout: 300_000 })
const itemView = (tab) => tab.evaluate(async () => {
  const response = await fetch('/api/comms/outbox/items/00000000-0000-4000-8000-0000000000c1')
  return (await response.json()).data
})
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const pictureInputs = (panel) => panel.locator('input[type="file"]')
const chooseDoc = async (panel, label, title) => {
  await panel.getByLabel('Space', { exact: true }).selectOption({ label: 'Sales library' })
  const item = panel.getByLabel(label, { exact: true })
  await item.locator('option', { hasText: title }).waitFor({ state: 'attached' })
  await item.selectOption({ label: title })
}
const pictureFile = async (tab) => {
  const bytes = await tab.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 150
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#29365a'
    ctx.fillRect(0, 0, 320, 150)
    ctx.fillStyle = '#ffddab'
    ctx.font = 'bold 24px Georgia'
    ctx.textAlign = 'center'
    ctx.fillText('Rush Pale Ale', 160, 108)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  return { name: 'Rush Pale Ale.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64') }
}

try {
  await mkdir(output, { recursive: true })
  const html = await fetch(origin).then((reply) => reply.text())
  assert.match(html, /@vite\/client/, 'the dedicated Vite server is ready')
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: 900 } })
    const tab = await context.newPage()
    tab.setDefaultTimeout(40_000)
    const errors = []
    tab.on('pageerror', (error) => errors.push(error.stack ?? String(error)))
    const shot = (name) => tab.screenshot({ path: resolve(output, `${name}-${width}.png`), animations: 'disabled' })
    const editor = tab.getByRole('textbox', { name: 'Text', exact: true })
    const insert = tab.getByRole('group', { name: 'Insert', exact: true })
    const panel = tab.getByRole('dialog')
    const notice = tab.getByTestId('outbox-document-shares')
    const send = button(tab, 'Send email')
    const schedule = button(tab, 'Schedule…')
    const moveCaret = async () => {
      await editor.locator('p').first().click()
      await editor.press('Control+End')
      await editor.press('Enter')
    }
    const open = async (kind) => {
      await button(insert, kind).click()
      await panel.waitFor()
    }
    const add = async () => {
      await button(panel, 'Insert').click()
      await panel.waitFor({ state: 'hidden' })
    }
    const pics = (name) => editor.locator('img').and(tab.getByRole('img', { name, exact: true }))
    const controls = tab.getByRole('toolbar', { name: 'Picture actions' })

    await go(tab, 'journey')
    await editor.waitFor({ timeout: 240_000 })
    assert.equal(Object.hasOwn(await itemView(tab), 'documentShares'), false)
    assert.equal(await notice.count(), 0)
    await shot('composer')
    const file = await pictureFile(tab)

    await editor.locator('p').first().click()
    await editor.press('End')
    await editor.press('Enter')
    await open('Picture')
    await shot('picture-computer')
    await pictureInputs(panel).setInputFiles(file)
    await add()
    const local = pics('Rush Pale Ale')
    await local.waitFor()
    const position = await editor.locator('p').evaluateAll((paragraphs) => paragraphs.map((p) =>
      p.querySelector('img[alt="Rush Pale Ale"]') ? 'picture' : p.textContent))
    const preceding = position.findIndex((line) => line?.includes('Hi Sarah'))
    const following = position.findIndex((line) => line?.includes('Here is a look'))
    assert.ok(preceding < position.indexOf('picture') && position.indexOf('picture') < following, position.join(' | '))
    await local.click()
    await controls.waitFor()
    await shot('picture-actions')
    await button(controls, 'Link').click()
    const link = tab.getByLabel('Link URL', { exact: true })
    await link.fill('invalid address')
    await tab.getByText('Enter a web, email, phone or Nessie document link.').waitFor()
    await link.fill('https://rush.example/trade')
    await shot('picture-link')
    await link.press('Enter')
    const play = button(controls, 'Play button')
    await play.click()
    assert.equal(await play.getAttribute('aria-pressed'), 'true')
    await editor.getByTestId('markdown-picture-play').waitFor()
    await play.click()
    assert.equal(await play.getAttribute('aria-pressed'), 'false')
    await play.click()
    await button(controls, 'Description').click()
    const description = tab.getByRole('textbox', { name: 'Description', exact: true })
    await description.fill('Rush Pale Ale pump clip')
    await shot('picture-description')
    await description.press('Enter')
    await pics('Rush Pale Ale pump clip').waitFor()

    await moveCaret()
    await open('Picture')
    await panel.getByRole('radio', { name: 'Documents' }).click()
    await chooseDoc(panel, 'Picture', 'Taproom.png')
    await shot('picture-documents')
    await add()
    const documentsPicture = pics('Taproom.png')
    assert.equal(await documentsPicture.getAttribute('data-attachment-src'),
      '/api/attachments/f0000000-0000-4000-8000-000000000005')
    await documentsPicture.click()
    await button(controls, 'Remove').click()
    await pics('Taproom.png').waitFor({ state: 'hidden' })

    await moveCaret()
    await open('Video')
    await panel.getByLabel('Video link').fill('https://video.example/brewery')
    await shot('video-link')
    await add()
    await pics('Meet our brewers').waitFor()

    await moveCaret()
    await open('Video')
    await panel.getByLabel('Video link').fill('https://video.example/no-picture')
    await button(panel, 'Insert').click()
    await panel.getByText('We couldn’t get a picture for this video.', { exact: false }).waitFor()
    await shot('video-link-picture-needed')
    await pictureInputs(panel).setInputFiles(file)
    await add()

    for (const [title, name] of [['Brewery tour.webm', 'video-documents'], ['Archive reel.mov', 'video-documents-picture-needed']]) {
      await moveCaret()
      await open('Video')
      await panel.getByRole('radio', { name: 'Documents' }).click()
      await chooseDoc(panel, 'Video', title)
      if (title === 'Archive reel.mov') {
        await button(panel, 'Insert').click()
        await panel.getByText('We couldn’t get a picture for this video.', { exact: false }).waitFor()
        await shot(name)
        await pictureInputs(panel).setInputFiles(file)
      } else await shot(name)
      await add()
      await pics(title).waitFor()
    }

    await moveCaret()
    await open('Document')
    await chooseDoc(panel, 'Document', 'Trade price list.pdf')
    for (const omitted of ['Regional forecast', 'Design archive', 'Planning folder']) {
      assert.equal(await panel.locator('option', { hasText: omitted }).count(), 0)
    }
    await shot('document-picker')
    await add()
    const card = editor.getByTestId('markdown-document-card')
    await card.getByText('Trade price list.pdf').waitFor()
    await card.getByText(/PDF.*KB/).waitFor()
    await shot('document-card')
    await notice.getByText(/Sending shares 3 documents/).waitFor()
    await shot('will-share')
    const saved = (await itemView(tab)).message.body
    assert.match(saved, /\[!\[Rush Pale Ale pump clip\]\([^)]*#play\)\]\(https:\/\/rush\.example\/trade\)/, saved)
    await tab.evaluate(() => window.emailMediaFixture.removeUploadedPicture())
    await send.click()
    await tab.getByRole('alert').getByText('The picture “Rush Pale Ale pump clip” is no longer available.').waitFor()
      .catch(async (error) => {
        console.error(await tab.getByRole('alert').allTextContents(), errors)
        throw error
      })
    await shot('send-refused')

    for (const state of ['will-share-one', 'blocked', 'unavailable', 'shared', 'failure', 'sent']) {
      await go(tab, state)
      await tab.getByTestId('markdown-document-card').getByText('Trade price list.pdf').waitFor()
      if (state === 'blocked' || state === 'unavailable') {
        await notice.getByText(/You can’t share Trade price list.pdf/).waitFor()
        await notice.getByText(/ask someone with permission to share it in Documents/).waitFor()
        assert.ok(await send.isDisabled())
        assert.ok(await schedule.isDisabled())
        await shot(state)
        await tab.getByRole('button', { name: 'Remove Trade price list.pdf' }).click()
        await notice.waitFor({ state: 'hidden' })
        assert.ok(await send.isEnabled())
      } else {
        if (state === 'will-share-one') await notice.getByText(/Sending shares 1 document by link/).waitFor()
        if (state === 'shared' || state === 'sent') assert.equal(await notice.count(), 0)
        if (state === 'sent') {
          assert.equal(await insert.count(), 0)
          assert.equal(await tab.getByRole('link', { name: 'Meet our brewers' }).getAttribute('href'),
            'https://video.example/brewery')
          await tab.getByTestId('markdown-picture-play').waitFor()
        }
        if (state === 'failure') await tab.getByText(/A picture or linked document is no longer available/).waitFor()
        await shot(state)
      }
    }
    await go(tab, 'empty-shares')
    await editor.waitFor()
    assert.deepEqual((await itemView(tab)).documentShares, [])
    assert.equal(await notice.count(), 0)
    assert.deepEqual(errors, [], `${width}px fixture page errors`)
    console.log(`${width}px: picture upload and Documents, picture controls, video previews and frames with recovery, card, sharing, refused Send and sent view passed`)
    await context.close()
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
