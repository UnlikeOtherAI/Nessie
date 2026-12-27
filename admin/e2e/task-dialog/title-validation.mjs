import assert from 'node:assert/strict'

const required = 'A ticket needs a title.'
const held = 'A ticket needs a title. Until it has one, it keeps the old title.'
const titleField = dialog => dialog.getByRole('textbox', { name: 'Title' })

async function checkError(dialog, copy) {
  const error = dialog.getByText(copy, { exact: true })
  await error.waitFor()
  const title = titleField(dialog)
  assert.equal(await title.getAttribute('aria-invalid'), 'true')
  assert.equal(await error.getAttribute('role'), 'alert')
  const id = await error.getAttribute('id')
  assert.ok(id && (await title.getAttribute('aria-describedby'))?.split(' ').includes(id))
}

export async function runTitleValidationProofs({ browser, calls, captureBaseline, desktop, open, routeBytes, shot }) {
  for (const width of [1280, 390]) {
    const phone = width === 390
    const context = phone
      ? await browser.newContext({ hasTouch: true, isMobile: true, viewport: { height: 844, width } })
      : desktop
    if (phone) await routeBytes(context)
    const page = await open(context, 'scenario=create')
    await page.setViewportSize({ height: phone ? 844 : 900, width })
    const dialog = page.getByRole('dialog', { name: 'New task' })
    await dialog.waitFor()
    if (!captureBaseline) {
      assert.equal(await dialog.getByText(required, { exact: true }).count(), 0)
      await dialog.getByRole('button', { name: 'Create task', exact: true }).click()
      await checkError(dialog, required)
      assert.equal(await dialog.getByText(held, { exact: true }).count(), 0, 'a new ticket has no old title')
      assert.equal((await calls(page)).some(call => call.method === 'POST' && call.path === '/api/v1/tasks'), false)
    }
    await page.screenshot({ animations: 'disabled', fullPage: true,
      path: shot(`create-validation-${captureBaseline ? 'before' : 'after'}-${width}.png`) })
    if (!captureBaseline) {
      await titleField(dialog).fill('Check the title')
      await dialog.getByText(required, { exact: true }).waitFor({ state: 'hidden' })
      assert.notEqual(await titleField(dialog).getAttribute('aria-invalid'), 'true')
    }
    await page.close()

    if (!captureBaseline) {
      const edit = await open(context, 'scenario=details')
      const details = edit.getByRole('dialog', { name: 'Task details' })
      const title = titleField(details)
      await title.fill('   ')
      await title.press('Enter')
      await checkError(details, held)
      assert.equal((await calls(edit)).some(call => call.method !== 'GET' && call.body?.title !== undefined), false)
      await edit.close()
    }
    if (phone) await context.close()
  }
}
