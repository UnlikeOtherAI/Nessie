import assert from 'node:assert/strict'

export const runCreateImageProof = async ({ browser, calls, open, png, routeBytes, shot }) => {
  const context = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
    viewport: { width: 1280, height: 1000 },
  })
  const release = Promise.withResolvers()
  try {
    await routeBytes(context)
    const ids = []
    await context.route('**/api/v1/knowledge/uploads', async (route) => {
      const request = route.request()
      assert.match(request.headers()['content-type'], /^multipart\/form-data; boundary=/)
      assert.match(request.postData() ?? '', /Content-Type: image\/png/i)
      const id = `80000000-0000-4000-8000-${String(ids.length + 1).padStart(12, '0')}`
      ids.push(id)
      await release.promise
      await route.fulfill({ status: 201, json: { data: {
        createdAt: new Date().toISOString(), filename: 'screenshot.png', id, kind: 'image', mime: 'image/png',
        organizationId: '10000000-0000-4000-8000-000000000001', sizeBytes: String(png.length), hasThumbnail: false,
      } } })
    })

    const page = await open(context, 'scenario=create')
    const dialog = page.getByRole('dialog', { name: 'New task' })
    const title = dialog.getByRole('textbox', { name: 'Title' })
    const description = dialog.getByRole('textbox', { name: 'Description' })
    const create = dialog.getByRole('button', { name: 'Create task', exact: true })
    await title.fill('Images on a new project ticket')
    await description.fill('Steps to reproduce')
    await page.evaluate(async (bytes) => {
      const png = new Blob([new Uint8Array(bytes)], { type: 'image/png' })
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    }, [...png])
    const pasted = page.waitForRequest('**/api/v1/knowledge/uploads')
    await description.press('ControlOrMeta+V')
    await pasted
    const picked = page.waitForRequest('**/api/v1/knowledge/uploads')
    const fileChooser = page.waitForEvent('filechooser')
    await dialog.getByRole('button', { name: 'Image', exact: true }).click()
    await (await fileChooser).setFiles({ buffer: png, mimeType: 'image/png', name: 'picked.png' })
    await picked
    await create.waitFor()
    assert.ok(await create.isDisabled(), 'Create is unavailable while either image is uploading')
    assert.ok(await dialog.getByRole('button', { name: 'Done', exact: true }).isDisabled())
    await title.press('Enter')
    assert.equal((await calls(page)).some((call) => call.path === '/api/v1/tasks' && call.method === 'POST'), false)

    release.resolve()
    const images = description.locator('img')
    await images.nth(1).waitFor()
    for (const image of await images.all()) {
      await image.evaluate((img) => img.decode())
    }
    await page.screenshot({ path: shot('new-project-ticket-images.png') })
    await create.click()
    await page.waitForFunction(() => window.taskDialogCalls
      .some((call) => call.path === '/api/v1/tasks' && call.method === 'POST'))
    const request = (await calls(page)).find((call) => call.path === '/api/v1/tasks' && call.method === 'POST')
    assert.deepEqual(request?.body.attachmentIds, ids)
    assert.match(request?.body.detail, /Steps to reproduce/)
    for (const id of ids) assert.ok(request.body.detail.includes(`(/api/attachments/${id})`))
    console.log('Project ticket image paste and file picking passed')
  } finally {
    release.resolve()
    await context.close()
  }
}
