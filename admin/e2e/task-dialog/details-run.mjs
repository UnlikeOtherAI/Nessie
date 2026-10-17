import assert from 'node:assert/strict'

const admitDraftScope = (page) => page.evaluate(async () => {
  const { activateTeamContent } = await import('/src/lib/team-content-context.ts')
  activateTeamContent({ apiOrigin: location.origin, userId: '20000000-0000-4000-8000-000000000001',
    organizationId: '10000000-0000-4000-8000-000000000001', teamId: '10000000-0000-4000-8000-000000000012' })
})
const storedCommentDraft = (page) => page.evaluate(() => {
  const key = Object.keys(localStorage).find((entry) => entry.endsWith(':draft:task-comment:10000000-0000-4000-8000-000000000006'))
  return key ? JSON.parse(localStorage.getItem(key)) : null
})

/** Real inputs and upload destinations, on desktop and phone. */
export const runDetailsProofs = async ({ browser, calls, open, routeBytes, settled, shot, failNextDocument }) => {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1100 }, hasTouch: width < 768 })
    await routeBytes(context)
    {
      const page = await open(context, 'scenario=details&postFail=1')
      const dialog = page.getByRole('dialog', { name: 'Task details' })
      const description = dialog.getByTestId('task-description-read')
      await description.waitFor()
      const descriptionBox = await description.boundingBox()
      assert.ok(descriptionBox.height < 45)
      assert.ok(descriptionBox.x + descriptionBox.width <= width, 'excerpt stays inside the viewport')
      assert.equal(await dialog.evaluate((node) => node.scrollWidth > node.clientWidth), false, 'dialog has no horizontal overflow')
      assert.equal(await dialog.getByRole('toolbar').count(), 0)
      await description.click()
      await dialog.getByRole('toolbar', { name: 'Formatting' }).waitFor()
      await settled(page)
      await page.screenshot({ path: shot(`60-description-expanded-${width}.png`) })
      await dialog.getByRole('button', { name: 'Done', exact: true }).click()
      assert.equal(await dialog.getByRole('toolbar').count(), 0)
      const composer = dialog.getByTestId('task-comment-composer')
      const input = composer.getByRole('textbox', { name: 'Comment', exact: true })
      assert.equal(await input.evaluate((node) => node.tagName), 'TEXTAREA')
      await input.fill('Comment draft survives both upload choices.')
      await composer.getByRole('button', { name: 'Attach', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Upload file as document' }).waitFor()
      await settled(page)
      await page.screenshot({ path: shot(`61-attach-menu-${width}.png`) })
      if (width === 390) {
        await page.keyboard.press('Escape')
        await page.getByRole('menuitem', { name: 'Upload file as document' }).waitFor({ state: 'hidden' })
        assert.equal(await dialog.isVisible(), true, 'the phone menu owns Escape above its dialog')
        await composer.getByRole('button', { name: 'Attach', exact: true }).click()
      }
      await page.getByRole('menuitem', { name: 'Upload file as document' }).click()
      failNextDocument()
      await composer.getByTestId('task-comment-document-input').setInputFiles({
        buffer: Buffer.from('document brief'), mimeType: 'text/plain', name: 'brief.txt',
      })
      await composer.getByRole('alert').waitFor()
      assert.equal(await input.inputValue(), 'Comment draft survives both upload choices.')
      await composer.getByRole('button', { name: 'Retry', exact: true }).click()
      await dialog.getByTestId('task-documents').getByText('brief.txt', { exact: true }).waitFor()
      assert.equal(await input.inputValue(), 'Comment draft survives both upload choices.')
      const documentWrite = (await calls(page)).find((call) => call.path.endsWith('/files') && call.method === 'POST')
      assert.ok(documentWrite, 'the document upload uses the ticket Knowledge route')
      await composer.getByRole('button', { name: 'Attach', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Upload file as attachment' }).click()
      await composer.getByTestId('task-comment-attachment-input').setInputFiles({
        buffer: Buffer.from('comment attachment'), mimeType: 'text/plain', name: 'notes.txt',
      })
      await composer.getByText('notes.txt', { exact: true }).waitFor()
      await composer.getByRole('button', { name: 'Post', exact: true }).click()
      await composer.getByRole('alert').waitFor()
      assert.equal(await input.inputValue(), 'Comment draft survives both upload choices.')
      await composer.getByText('notes.txt', { exact: true }).waitFor()
      await settled(page)
      await page.screenshot({ path: shot(`62-comment-retry-${width}.png`) })
      await composer.getByRole('button', { name: 'Post', exact: true }).click()
      await dialog.getByText('Comment draft survives both upload choices.', { exact: true }).waitFor()
      const posted = (await calls(page)).filter((call) => call.path.endsWith('/comments') && call.method === 'POST').at(-1)
      assert.equal(posted.body.attachmentIds.length, 1)
      assert.equal(await input.inputValue(), '')
      await page.close()
    }
    {
      let releaseRefresh
      let refreshStarted
      const refreshHeld = new Promise((resolve) => { releaseRefresh = resolve })
      const refreshReached = new Promise((resolve) => { refreshStarted = resolve })
      const refreshRoute = '**/api/auth/refresh'
      await context.route(refreshRoute, async (route) => {
        refreshStarted()
        await refreshHeld
        await route.fulfill({ body: '{"error":{"message":"signed out"}}', contentType: 'application/json', status: 401 })
      })
      const created = context.waitForEvent('page', { timeout: 20_000 })
      const opening = open(context, 'scenario=details')
      // Both operations can reject while the refresh handler is deliberately held.
      void opening.catch(() => {})
      let page
      let deadline
      try {
        page = await created
        await Promise.race([
          refreshReached,
          new Promise((_, reject) => {
            deadline = setTimeout(() => reject(new Error('Session refresh did not reach the held route within 20s')), 20_000)
          }),
        ])
        assert.equal(await page.locator('[data-ready="true"]').count(), 0,
          'the fixture cannot advertise readiness while session retirement is pending')
        assert.equal(await page.locator('[data-comment-id]').count(), 0,
          'product queries mount only after session restoration has finished clearing the cache')
        releaseRefresh()
        await opening
        const dialog = page.getByRole('dialog', { name: 'Task details' })
        await dialog.getByRole('button', { name: 'Comment actions' }).click()
        await page.getByRole('menuitem', { name: 'Edit', exact: true }).waitFor()
        await settled(page)
        await page.screenshot({ path: shot(`64-comment-menu-${width}.png`) })
        await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
        const editor = dialog.getByRole('textbox', { name: 'Edit comment', exact: true })
        assert.equal(await editor.evaluate((node) => node.tagName), 'TEXTAREA')
        assert.equal(await dialog.getByRole('toolbar').count(), 0)
        await editor.fill('Revised plain comment.')
        await editor.press('Control+Enter')
        await dialog.getByText('Revised plain comment.', { exact: true }).waitFor()
      } finally {
        clearTimeout(deadline)
        releaseRefresh()
        await context.unroute(refreshRoute)
        // Closing the page also settles open() if readiness failed before refresh.
        if (page) await page.close()
        await Promise.allSettled([opening])
      }
    }
    {
      const page = await open(context, 'scenario=details')
      await settled(page)
      await admitDraftScope(page)
      const composer = page.getByTestId('task-comment-composer')
      const input = composer.getByRole('textbox', { name: 'Comment', exact: true })
      await input.fill('Draft restored with its completed upload.')
      await composer.getByTestId('task-comment-attachment-input').setInputFiles({
        buffer: Buffer.from('draft file'), mimeType: 'text/plain', name: 'notes.txt',
      })
      await page.waitForFunction(() => Object.entries(localStorage).some(([key, value]) =>
        key.includes(':draft:task-comment:') && JSON.parse(value).attachments?.length === 1))
      assert.equal((await storedCommentDraft(page)).text, 'Draft restored with its completed upload.')
      await page.goto(`${page.url()}&keep=1`)
      await page.locator('[data-ready="true"]').waitFor()
      await settled(page)
      await admitDraftScope(page)
      await page.waitForFunction(() => document.querySelector('textarea[aria-label="Comment"]')?.value
        === 'Draft restored with its completed upload.')
      await composer.getByText('notes.txt', { exact: true }).waitFor()
      await composer.getByRole('button', { name: 'Post', exact: true }).click()
      await page.getByText('Draft restored with its completed upload.', { exact: true }).waitFor()
      assert.equal(await storedCommentDraft(page), null, 'successful post clears the durable draft')
      const posted = (await calls(page)).find((call) => call.path.endsWith('/comments') && call.method === 'POST')
      assert.equal(posted.body.attachmentIds.length, 1)
      await page.close()
    }
    {
      const page = await open(context, 'scenario=columns')
      await page.getByRole('tab', { name: 'Columns', selected: true }).waitFor()
      const choose = page.getByRole('button', { name: 'Emoji for To do', exact: true })
      await choose.click()
      const picker = page.getByRole('dialog', { name: 'Emoji for To do', exact: true })
      await picker.getByRole('textbox').fill('eyes')
      await picker.locator('button[data-unified="1f440"]').first().click()
      await choose.getByText('👀', { exact: true }).waitFor()
      const changed = (await calls(page)).find((call) => call.method === 'PATCH' && call.path.endsWith('/columns/10000000-0000-4000-8000-000000000004'))
      assert.equal(changed.body.iconEmoji, '👀')
      await settled(page)
      await page.screenshot({ path: shot(`63-column-emoji-${width}.png`) })
      await choose.click()
      await page.getByRole('dialog', { name: 'Emoji for To do', exact: true }).getByRole('button', { name: 'Remove emoji' }).click()
      const cleared = (await calls(page)).filter((call) => call.method === 'PATCH' && call.path.endsWith('/columns/10000000-0000-4000-8000-000000000004')).at(-1)
      assert.equal(cleared.body.iconEmoji, null)
      await page.getByRole('button', { name: 'Choose column emoji', exact: true }).click()
      const newPicker = page.getByRole('dialog', { name: 'Choose column emoji', exact: true })
      await newPicker.getByRole('textbox').fill('rocket')
      await newPicker.locator('button[data-unified="1f680"]').first().click()
      await page.getByRole('textbox', { name: 'New column name', exact: true }).fill('QA')
      await page.getByRole('button', { name: 'Add column', exact: true }).click()
      await page.getByRole('button', { name: 'Emoji for QA', exact: true }).getByText('🚀', { exact: true }).waitFor()
      const created = (await calls(page)).find((call) => call.method === 'POST' && call.path.endsWith('/columns'))
      assert.equal(created.body.iconEmoji, '🚀')
      await page.close()
    }
    await context.close()
  }
}
