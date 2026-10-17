import assert from 'node:assert/strict'
import {
  shot,
  IMAGE_ID,
  open,
  box,
  settled,
  calls,
  assertRemovedRow,
  assertViewerOwnsBack,
  assertDetails,
} from './dialog-fixture.mjs'

export const runAttachmentProofs = async ({ desktop }) => {
  // 12, 13 — removing a file asks why, and the row stays, saying so.
  {
    const page = await open(desktop, 'scenario=details')
    const dialog = await assertDetails(page)
    const attachments = dialog.getByTestId('task-attachments')
    await attachments.getByRole('button', { name: 'Remove profile.png' }).click()
    const confirm = page.getByRole('dialog', { name: 'Remove “profile.png”?' })
    await confirm.getByText('The file stays on the ticket, marked as removed by you, and can still be downloaded.').waitFor()
    await confirm.getByText('It is shown in the description and continues to appear there.').waitFor()
    await confirm.getByText('Optional — why it is being removed').waitFor()
    const reasonBox = confirm.getByRole('textbox', { name: 'Reason' })
    assert.ok(await reasonBox.evaluate((node) => node === document.activeElement), 'the reason has focus')
    const reasonText = 'Replaced by a sharper profile capture'
    await reasonBox.pressSequentially(reasonText)
    assert.equal(await confirm.getByTestId('remove-attachment-reason-count').innerText(), `${reasonText.length}/500`)
    assert.equal(await reasonBox.getAttribute('maxlength'), '500')
    // Enter is a newline, not a submit: the dialog stays open.
    await page.keyboard.press('Enter')
    assert.equal(await reasonBox.inputValue(), `${reasonText}\n`)
    await page.keyboard.press('Backspace')
    assert.equal((await calls(page)).filter((call) => call.method === 'DELETE').length, 0)
    await settled(page)
    await page.screenshot({ path: shot('12-remove-confirm.png') })

    // ⌘/Ctrl+Enter removes.
    await page.keyboard.press('Control+Enter')
    await confirm.waitFor({ state: 'hidden' })
    const removed = (await calls(page)).find((call) => call.method === 'DELETE')
    assert.equal(removed?.path, `/api/tasks/10000000-0000-4000-8000-000000000006/attachments/${IMAGE_ID}`)
    assert.deepEqual(removed?.body, { reason: reasonText }, 'the DELETE carries the reason')
    await assertRemovedRow(attachments, { byName: 'Ondřej Rafaj', id: IMAGE_ID, reason: `“${reasonText}”` })
    await attachments.getByText('Attachments · 2 · 2 removed').waitFor()
    // The bytes are still there, so the description keeps rendering the image.
    await dialog.getByTestId('task-description-read').waitFor()
    await attachments.scrollIntoViewIfNeeded()
    // No row under the pointer: a hover wash would read as a second state.
    await page.mouse.move(0, 0)
    await settled(page)
    await attachments.screenshot({ path: shot('13-attachment-removed.png') })
    await page.close()
  }

  // 14 — The full-size viewer over the ticket: from the Attachments list and
  // from a comment's files, it owns Back and the ticket stays open under it.
  {
    const page = await open(desktop, 'scenario=viewer-back')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    await dialog.getByTestId('task-attachments').locator('li[data-attachment-id]').first().waitFor()
    await assertViewerOwnsBack(page, dialog.getByTestId('task-attachments').locator(`li[data-attachment-id="${IMAGE_ID}"] button`).first(), {
      label: 'attachments list',
      screenshot: '14-viewer-over-ticket.png',
    })
    const commentFile = dialog.getByRole('button', { name: 'View render-trace.png' })
    await commentFile.scrollIntoViewIfNeeded()
    const comment = dialog.getByTestId('task-comments').locator('li[data-comment-id]').nth(1)
    const image = comment.getByRole('img', { name: 'render-trace.png' })
    await image.waitFor()
    assert.match(await image.getAttribute('src'), /^blob:/, 'the comment image uses the authenticated thumbnail preview')
    assert.ok(await comment.locator('button[aria-label="View render-trace.png"]').count(),
      'comment attachments use the shared MessageAttachments preview renderer')
    const pdfDownload = comment.getByRole('button', { name: /performance-profile\.pdf/ })
    await pdfDownload.waitFor()
    const providerLink = comment.getByRole('link', { name: 'Linear reference.txt ↗' })
    await providerLink.waitFor()
    assert.equal(await providerLink.getAttribute('href'), 'https://linear.app/acme/issue/ENG-142')
    assert.equal(await providerLink.getAttribute('target'), '_blank')
    assert.match(await providerLink.getAttribute('rel') ?? '', /noopener/, 'external links cannot reach the opener')
    await comment.evaluate((node) => node.scrollIntoView({ block: 'start', behavior: 'instant' }))
    for (const target of [image, pdfDownload, providerLink]) {
      const bounds = await box(target)
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 1100,
        'the scrolled comment screenshot includes each attachment row')
    }
    await settled(page)
    await page.screenshot({ path: shot('14-comment-attachment-renderers-scrolled.png') })
    await assertViewerOwnsBack(page, commentFile, { label: "a comment's file" })
    const downloadReady = page.waitForEvent('download')
    await pdfDownload.click()
    assert.equal((await downloadReady).suggestedFilename(), 'performance-profile.pdf',
      'a local PDF without a thumbnail keeps the canonical download action')
    await page.close()
  }

}
