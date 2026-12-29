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
  const response = await fetch('/api/v1/comms/outbox/items/00000000-0000-4000-8000-0000000000c1')
  return (await response.json()).data
})
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const placeCaretInGreeting = async (tab, editor) => {
  // A paragraph fills the editor's width. Clicking its centre can land after the greeting's final character.
  const greeting = editor.locator('p').first()
  assert.equal(await greeting.textContent(), 'Hi Sarah,')
  const position = await greeting.evaluate((paragraph) => {
    const firstLetter = document.createRange()
    firstLetter.setStart(paragraph.firstChild, 0)
    firstLetter.setEnd(paragraph.firstChild, 1)
    const letter = firstLetter.getBoundingClientRect()
    const box = paragraph.getBoundingClientRect()
    return { x: letter.left - box.left + letter.width / 4, y: letter.top - box.top + letter.height / 2 }
  })
  await greeting.click({ position })
  await tab.keyboard.press('Home')
  await tab.keyboard.press('ArrowRight')
  const caret = await greeting.evaluate((paragraph) => {
    const selection = window.getSelection()
    return {
      focused: document.activeElement === paragraph.closest('[contenteditable="true"]'),
      collapsed: selection?.isCollapsed,
      inGreeting: selection?.anchorNode === paragraph.firstChild,
      offset: selection?.anchorOffset,
    }
  })
  assert.deepEqual(caret, { focused: true, collapsed: true, inGreeting: true, offset: 1 },
    'the caret is after H in the greeting before opening Picture')
}
const choosePicture = async (tab, panel, file) => {
  const chooser = tab.waitForEvent('filechooser')
  await button(panel, 'Choose a picture…').click()
  await (await chooser).setFiles(file)
  await panel.getByText(file.name, { exact: true }).waitFor()
}
const chooseDoc = async (panel, label, title) => {
  await panel.getByLabel('Space', { exact: true }).selectOption({ label: 'Sales library' })
  const item = panel.getByLabel(label, { exact: true })
  await item.getByText(title, { exact: true }).waitFor({ state: 'attached' })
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
    const notice = tab.getByTestId('email-media-notice')
    const send = button(tab, 'Send email')
    const schedule = button(tab, 'Schedule…')
    const moveCaret = async () => {
      await editor.locator('p').first().click()
      await editor.press('Control+End')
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
    const assertAboveFooter = async (element) => {
      const bounds = await element.boundingBox()
      const footer = await send.boundingBox()
      assert.ok(bounds && footer && bounds.y + bounds.height <= footer.y, 'control sits above the action bar')
    }

    await go(tab, 'journey')
    await editor.waitFor({ timeout: 240_000 })
    assert.equal(await notice.count(), 0)
    for (const kind of ['Picture', 'Video', 'Document']) {
      assert.ok((await button(insert, kind).boundingBox())?.height >= 44, `${kind} has a 44 px target`)
    }
    await shot('composer')
    const file = await pictureFile(tab)

    await placeCaretInGreeting(tab, editor)
    await open('Picture')
    await shot('picture-computer')
    await choosePicture(tab, panel, file)
    await add()
    const local = pics('Rush Pale Ale')
    await local.waitFor()
    const position = await editor.locator('p').evaluateAll((paragraphs) => paragraphs.map((p) =>
      p.querySelector('img[alt="Rush Pale Ale"]') ? 'picture' : p.textContent))
    assert.deepEqual(position, ['Hi Sarah,', 'picture', 'Here is a look at Rush Brewery.'])
    await local.click()
    await controls.waitFor()
    const play = tab.getByRole('switch', { name: 'Show a play button' })
    assert.ok(await play.isDisabled())
    await tab.getByText('Add a link first').waitFor()
    await shot('picture-actions')
    await button(controls, 'Add link').click()
    const link = tab.getByLabel('Opens when the picture is pressed', { exact: true })
    await link.fill('invalid address')
    await tab.getByText('Enter a web, email, phone or Nessie document link.').waitFor()
    await link.fill('https://rush.example/trade')
    await assertAboveFooter(button(tab, 'Save'))
    await shot('picture-link')
    await button(tab, 'Save').click()
    await button(controls, 'Change link').waitFor()
    await play.click()
    assert.equal(await play.getAttribute('aria-checked'), 'true')
    await editor.getByTestId('markdown-picture-play').waitFor()
    await play.click()
    assert.equal(await play.getAttribute('aria-checked'), 'false')
    await play.click()
    await button(controls, 'Describe the picture').click()
    const description = tab.getByRole('textbox', {
      name: 'Shown when the picture cannot be displayed, and read aloud by screen readers', exact: true,
    })
    await description.fill('Rush Pale Ale pump clip')
    await assertAboveFooter(button(tab, 'Save'))
    await shot('picture-description')
    await button(tab, 'Save').click()
    await pics('Rush Pale Ale pump clip').waitFor()

    await moveCaret()
    await open('Picture')
    await panel.getByRole('radio', { name: 'Documents' }).click()
    await chooseDoc(panel, 'Picture', 'Full-size taproom.png')
    await panel.getByText(/Full-size taproom.png.*too large/).waitFor()
    assert.ok(await button(panel, 'Insert').isDisabled())
    await chooseDoc(panel, 'Picture', 'Taproom.png')
    await shot('picture-documents')
    await add()
    const documentsPicture = pics('Taproom')
    assert.equal(await documentsPicture.getAttribute('data-attachment-src'),
      '/api/attachments/f0000000-0000-4000-8000-000000000005')
    await documentsPicture.click()
    await button(controls, 'Remove').click()
    await pics('Taproom').waitFor({ state: 'hidden' })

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
    await panel.getByText('Video: https://video.example/no-picture').waitFor()
    await shot('video-link-picture-needed')
    await choosePicture(tab, panel, file)
    await add()

    for (const [title, name] of [['Brewery tour.webm', 'video-documents'], ['Archive reel.mov', 'video-documents-picture-needed']]) {
      await moveCaret()
      await open('Video')
      await panel.getByRole('radio', { name: 'Documents' }).click()
      if (title === 'Brewery tour.webm') {
        await chooseDoc(panel, 'Video', 'Live recording.mp4')
        await panel.getByText('Video: Live recording.mp4').waitFor()
        assert.equal(await tab.evaluate(() => window.emailMediaFixture.videoReads('largeVideo')), 0)
        await shot('video-documents-too-large')
        await button(panel, 'Change video').click()
      }
      await chooseDoc(panel, 'Video', title)
      const kind = title === 'Archive reel.mov' ? 'unplayable' : 'video'
      assert.equal(await tab.evaluate((key) => window.emailMediaFixture.videoReads(key), kind), 0)
      if (title === 'Archive reel.mov') {
        await button(panel, 'Insert').click()
        await panel.getByText('We couldn’t get a picture for this video.', { exact: false }).waitFor()
        await panel.getByText('Video: Archive reel.mov').waitFor()
        await shot(name)
        await choosePicture(tab, panel, file)
      } else await shot(name)
      await add()
      await pics(title).waitFor()
    }

    await moveCaret()
    await open('Document')
    await panel.getByText('When you send this email, anyone with the link can open this document.').waitFor()
    await chooseDoc(panel, 'Document', 'Trade price list.pdf')
    for (const omitted of ['Regional forecast', 'Design archive', 'Planning folder']) {
      assert.equal(await panel.locator('option', { hasText: omitted }).count(), 0)
    }
    await shot('document-picker')
    await add()
    const card = editor.getByTestId('markdown-document-card')
    await card.getByText('Trade price list.pdf').waitFor()
    await card.getByText(/PDF.*KB/).waitFor()
    await card.getByText('When you send this, anyone with the link can open it.').waitFor()
    await shot('document-card')
    await notice.getByText(/When you send this, anyone with the link can open: .*Trade price list.pdf/).waitFor()
    await notice.scrollIntoViewIfNeeded()
    await shot('will-share')
    const saved = (await itemView(tab)).message.body
    assert.match(saved, /\[!\[Rush Pale Ale pump clip\]\([^)]*#play\)\]\(https:\/\/rush\.example\/trade\)/, saved)
    await tab.evaluate(() => window.emailMediaFixture.removeUploadedPicture())
    await send.click()
    await notice.getByText(/picture “Rush Pale Ale pump clip” is no longer available/).waitFor()
      .catch(async (error) => {
        console.error(await tab.getByRole('alert').allTextContents(), errors)
        throw error
      })
    const refused = editor.locator('[data-media-error="true"]').filter({ hasText: 'Rush Pale Ale pump clip' })
    await refused.scrollIntoViewIfNeeded()
    assert.ok(await send.isDisabled())
    await shot('send-refused')

    for (const state of ['checking', 'will-share-one', 'blocked', 'unavailable', 'shared', 'failure', 'sent']) {
      await go(tab, state)
      const documentCard = tab.getByTestId('markdown-document-card')
      await documentCard.getByText('Trade price list.pdf', { exact: true }).waitFor()
      if (state === 'checking') {
        await notice.getByText('Checking whether these can be shared…').waitFor()
        assert.ok(await send.isEnabled())
        assert.ok(await schedule.isEnabled())
        await notice.scrollIntoViewIfNeeded()
        await shot(state)
        await notice.getByText(/You can stop sharing it in Documents/).waitFor()
        continue
      }
      if (state === 'blocked' || state === 'unavailable') {
        const words = state === 'blocked' ? /ask someone who can edit it in Documents to share it/
          : /Trade price list.pdf is no longer in Documents/
        await notice.getByText(words).waitFor()
        await documentCard.getByText(words).waitFor()
        assert.equal(await documentCard.getAttribute('data-media-error'), 'true')
        assert.ok(await send.isDisabled())
        assert.ok(await schedule.isDisabled())
        await notice.evaluate((node) => node.scrollIntoView({ block: 'nearest' }))
        await assertAboveFooter(notice)
        await shot(state)
        await tab.getByRole('button', { name: 'Remove Trade price list.pdf' }).click()
        await notice.waitFor({ state: 'hidden' })
        assert.ok(await send.isEnabled())
      } else {
        if (state === 'will-share-one') {
          await notice.getByText(/anyone with the link can open Trade price list.pdf/).waitFor()
          const signature = tab.locator('.email-composer-signature')
          // The signature is drawn as the HTML it will be sent as, inside its own frame.
          await signature.frameLocator('iframe').getByText(/Rush Brewery/).waitFor()
          await signature.frameLocator('iframe').getByText('sales@rush.example', { exact: false }).waitFor()
          await signature.scrollIntoViewIfNeeded()
          await assertAboveFooter(signature)
          await notice.scrollIntoViewIfNeeded()
          await assertAboveFooter(notice)
          const why = tab.getByText('Why this message', { exact: true })
          await why.scrollIntoViewIfNeeded()
          await assertAboveFooter(why)
        }
        if (state === 'shared') await documentCard.getByText('Anyone with the link can already open this.').waitFor()
        if (state === 'shared' || state === 'sent') assert.equal(await notice.count(), 0)
        if (state === 'sent') {
          assert.equal(await insert.count(), 0)
          const message = tab.getByTestId('outbox-email')
          assert.equal(await message.getByRole('link', { name: 'Meet our brewers', exact: true }).getAttribute('href'),
            'https://video.example/brewery')
          await message.getByTestId('markdown-picture-play').waitFor()
          await documentCard.getByText('Anyone with the link can open this.').waitFor()
          await tab.getByText(/No image load recorded/).waitFor()
        }
        if (state === 'failure') {
          const failure = tab.getByText(/It was not sent/)
          await failure.waitFor()
          await documentCard.getByText(/Trade price list.pdf is no longer in Documents/).waitFor()
          await failure.scrollIntoViewIfNeeded()
        }
        await shot(state)
      }
    }
    await go(tab, 'removed-document')
    await notice.getByText(/ask someone who can edit it in Documents to share it/).waitFor()
    assert.ok(await send.isDisabled())
    assert.ok(await schedule.isDisabled())
    await button(tab, 'Remove Trade price list.pdf').click()
    await notice.getByText(/Couldn’t check sharing/).waitFor()
    await pics('Taproom').waitFor()
    assert.doesNotMatch(await notice.innerText(), /Trade price list|ask someone who can edit it/)
    assert.ok(await send.isEnabled())
    assert.ok(await schedule.isEnabled())
    await shot('removed-document')

    await go(tab, 'new-email')
    await button(tab, 'New email').click()
    const firstEmail = tab.getByRole('dialog', { name: 'Email a customer' })
    await firstEmail.getByRole('textbox', { name: 'To', exact: true }).fill('sarah@crown-anchor.example')
    await firstEmail.getByRole('textbox', { name: 'Subject' }).fill('A guest ale from Rush')
    await firstEmail.getByRole('textbox', { name: 'Message' }).fill('Hi Sarah,')
    await button(insert, 'Document').click()
    const chooser = tab.getByRole('dialog', { name: 'Insert document' })
    await chooseDoc(chooser, 'Document', 'Trade price list.pdf')
    await chooser.getByText('When you send this email, anyone with the link can open this document.').waitFor()
    await shot('new-email-document-picker')
    await button(chooser, 'Insert').click()
    const newCard = firstEmail.getByTestId('markdown-document-card')
    await newCard.getByText('When you send this, anyone with the link can open it.').waitFor()
    await button(firstEmail, 'Send').evaluate((node) => node.scrollIntoView({ block: 'nearest' }))
    await shot('new-email-document-card')
    assert.deepEqual(errors, [], `${width}px fixture page errors`)
    console.log(`${width}px: picture upload and Documents, picture controls, video previews and frames with recovery, card, sharing, refused Send and sent view passed`)
    await context.close()
  }
} finally {
  await browser?.close()
  await stopProcess(admin)
}
