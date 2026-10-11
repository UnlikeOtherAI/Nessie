// A customer's files in the reader, and files sent from the reply card
// (docs/plans/2026-09-28-comms/inbox.md §4–§5): the two photos as previews
// that open the full-size viewer, the receipt as a card, a file Nessie could
// not fetch with Try again, a file staged and sent on Facebook, and no
// paperclip on Instagram, which sends words only.
import { assert } from './meta-harness.mjs'
import { fileIds } from './attachment-fixtures.mjs'
import { metaIds } from './meta-fixtures.mjs'

const DANA = `/comms/conversations/${metaIds.dana}`

export const walkAttachments = async (h) => {
  const { fixture, page } = h
  const meta = fixture.meta
  meta.setConversation(metaIds.dana, { assignedUserId: metaIds.user, assignedUserLabel: 'Alex Example' })
  meta.setAutomation(metaIds.dana, 'paused_by_person')
  meta.setReplyWindow(metaIds.dana, 'open')
  // A row whose latest message has no words says what it carried.
  await h.goto('/comms/inbox')
  await page.getByText('(Story mention)').waitFor()
  await h.shot('inbox', 'wordless-preview')
  await h.goto(DANA)
  await page.getByRole('heading', { name: 'Dana Whitfield' }).waitFor()
  const files = page.locator(`[data-testid="comms-attachments"]`).filter({
    has: page.getByTestId('comms-attachment-image'),
  })
  await files.waitFor()
  await files.scrollIntoViewIfNeeded()
  const images = files.getByTestId('comms-attachment-image')
  assert(await images.count() === 2, `two photos, found ${await images.count()}`)
  // The previews are the pictures the attachment routes served, laid out in the grid.
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="comms-attachment-image"] img')]
    .filter((image) => image.complete && image.naturalWidth > 0).length === 2)
  const box = await images.first().boundingBox()
  assert(box && box.width <= 160 && box.width >= 60, `a grid tile is ${JSON.stringify(box)}`)
  const card = files.getByTestId('comms-attachment-file')
  await card.getByText('Order 1182 receipt — Harbour Books.pdf').waitFor()
  await card.getByText('178 KB').waitFor()
  await card.getByRole('button', { name: 'Download Order 1182 receipt — Harbour Books.pdf' }).waitFor()
  await files.getByText("Couldn't get the file").waitFor()
  await h.shot('timeline-files', 'facebook')

  // A picture opens full size in the shared viewer, and Escape closes it.
  await images.first().click()
  const viewer = page.getByTestId('attachment-viewer')
  await viewer.waitFor()
  await viewer.getByRole('heading', { name: 'quiet-tide-cover.png' }).waitFor()
  await viewer.getByRole('button', { name: 'Download' }).waitFor()
  await page.waitForFunction(() => {
    const image = document.querySelector('[data-testid="attachment-viewer-body"] img')
    return Boolean(image && image.complete && image.naturalWidth === 480)
  })
  await h.shot('timeline-files', 'viewer')
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })

  // A person who manages the channel asks again for the file Nessie gave up on.
  await files.getByRole('button', { name: 'Try again' }).click()
  await files.getByText('Getting the file…').waitFor()
  assert(fixture.files.retried.at(-1) === fileIds.message, `retried ${JSON.stringify(fixture.files.retried)}`)

  // The paperclip stages a file through the upload route, and the reply carries
  // it. The toolbar unfolds once the reply card has the person's attention.
  await page.locator('textarea.comms-compose-editor').fill('Here are our opening hours.')
  const attach = page.getByRole('button', { name: 'Attach files' })
  await attach.waitFor()
  await page.getByTestId('comms-reply-file-input').setInputFiles({
    name: 'opening-hours.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
  })
  const chip = page.getByTestId('composer-attachment-chip')
  await chip.getByText('opening-hours.pdf').waitFor()
  await chip.getByText('20 KB').or(chip.getByText(/^\d+ B$/)).first().waitFor()
  assert(fixture.files.uploads.length === 1 && fixture.files.uploads[0].startsWith('multipart/form-data'),
    `the upload: ${JSON.stringify(fixture.files.uploads)}`)
  await h.shot('composer', 'file-staged')
  await page.locator('button.admin-compose-send').click()
  await page.getByText('Reply sent.').waitFor()
  const sent = h.posted('POST', `/conversations/${metaIds.dana}/replies`).at(-1)
  assert(JSON.stringify(sent.attachmentIds) === JSON.stringify([fileIds.upload]),
    `the reply's files: ${JSON.stringify(sent)}`)
  assert(await page.getByTestId('composer-attachment-chip').count() === 0, 'the sent file is still staged')

  // Instagram takes words only: no paperclip, even with the toolbar open.
  meta.setConversation(metaIds.zoe, { assignedUserId: metaIds.user, assignedUserLabel: 'Alex Example' })
  await h.goto(`/comms/conversations/${metaIds.zoe}`)
  await page.locator('textarea.comms-compose-editor').fill('Ja, wir liefern nach Berlin.')
  await page.getByRole('button', { name: 'Saved replies' }).or(page.locator('button.admin-compose-send')).first().waitFor()
  assert(await page.getByRole('button', { name: 'Attach files' }).count() === 0, 'Instagram offers a paperclip')
}
