import assert from 'node:assert/strict'
import { shot, IMAGE_ID, open, routeBytes, box, settled, assertViewerOwnsBack } from './dialog-fixture.mjs'

export const runPhoneProofs = async ({ browser }) => {
  // 08, 09 — the phone: stacked in DOM order, the popover below the field.
  const phone = await browser.newContext({
    hasTouch: true, isMobile: true, viewport: { height: 812, width: 390 },
  })
  await routeBytes(phone)
  {
    const page = await open(phone, 'scenario=details')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    await dialog.getByTestId('task-description-read').waitFor()
    const panel = await box(dialog)
    assert.ok(panel.width >= 330, `the dialog uses the phone's width (${panel.width}px)`)
    const head = await box(dialog.locator('.task-dialog-head'))
    const meta = await box(dialog.locator('.task-dialog-meta'))
    const body = await box(dialog.locator('.task-dialog-body'))
    assert.ok(head.y < meta.y && meta.y < body.y, 'head, meta, body stack in that order')
    assert.ok(Math.abs(meta.x - head.x) < 2, 'one column')
    const remove = await box(dialog.getByRole('button', { name: 'Remove Performance' }))
    assert.ok(remove.width >= 44, `a pill × is a 44 px target under a finger (${remove.width}px)`)
    await settled(page)
    await page.screenshot({ path: shot('08-phone-details.png') })

    const input = dialog.getByRole('combobox', { name: 'Labels' })
    await input.scrollIntoViewIfNeeded()
    await input.focus()
    const list = page.getByRole('listbox', { name: 'Labels' })
    await list.waitFor()
    const field = await box(dialog.locator('.admin-token-input').first())
    const popover = await box(page.locator('.admin-token-input-popover'))
    assert.ok(popover.y >= field.y + field.height - 1, 'the list opens below the field')
    assert.ok(popover.height <= 812 * 0.4 + 60, 'and stays within 40vh plus its footer')
    await settled(page)
    await page.screenshot({ path: shot('09-phone-labels-open.png') })
    await page.close()
  }
  // 18 — the work chip on a phone: first in the meta group, under the title.
  {
    const page = await open(phone, 'scenario=details&work=active')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    const chip = dialog.getByTestId('ticket-work-chip')
    await chip.waitFor()
    await chip.scrollIntoViewIfNeeded()
    const chipBox = await box(chip)
    assert.ok(chipBox.width <= 390 && chipBox.x >= 0, 'the chip fits the phone')
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(scroll <= 390, `nothing scrolls sideways (${scroll})`)
    await settled(page)
    await page.screenshot({ path: shot('18-phone-work.png') })
    await page.close()
  }
  // 15 — On a phone the header Back is the doorway most people press.
  {
    const page = await open(phone, 'scenario=viewer-back')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    const row = dialog.getByTestId('task-attachments').locator(`li[data-attachment-id="${IMAGE_ID}"] button`).first()
    await row.scrollIntoViewIfNeeded()
    await assertViewerOwnsBack(page, row, { label: 'phone header Back', screenshot: '15-phone-viewer-over-ticket.png' })
    const comment = dialog.getByTestId('task-comments').locator('li[data-comment-id]').nth(1)
    await comment.evaluate((node) => node.scrollIntoView({ block: 'start', behavior: 'instant' }))
    const image = comment.getByRole('img', { name: 'render-trace.png' })
    const pdf = comment.getByRole('button', { name: /performance-profile\.pdf/ })
    const external = comment.getByRole('link', { name: 'Linear reference.txt ↗' })
    await Promise.all([image.waitFor(), pdf.waitFor(), external.waitFor()])
    for (const target of [image, pdf, external]) {
      const bounds = await box(target)
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 812,
        'the phone screenshot includes the scrolled image, PDF and external attachment rows')
    }
    assert.match(await image.getAttribute('src'), /^blob:/)
    assert.equal(await external.getAttribute('target'), '_blank')
    assert.match(await external.getAttribute('rel') ?? '', /noopener/)
    await settled(page)
    await page.screenshot({ path: shot('15-phone-comment-attachment-renderers-scrolled.png') })
    await page.close()
  }
  await phone.close()
}
