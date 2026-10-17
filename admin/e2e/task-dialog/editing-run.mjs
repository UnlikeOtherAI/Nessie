import { png, me } from './dialog-fixture.mjs'
import assert from 'node:assert/strict'
import {
  shot,
  uploads,
  PROJECT,
  BOARD,
  OTHER_BOARD,
  OTHER_PROJECT,
  PERSON,
  open,
  routeBytes,
  box,
  pillNames,
  settled,
  calls,
  assertRemovedRow,
  assertDetails,
} from './dialog-fixture.mjs'

export const runEditingProofs = async ({ desktop, browser }) => {
  // 01 — the details layout, in the dark default and in daylight.
  for (const [theme, name] of [[null, '01-details-desktop.png'], ['daylight', '01-details-desktop-light.png']]) {
    const page = await open(desktop, `scenario=details${theme ? `&theme=${theme}` : ''}`)
    await assertDetails(page)
    // Tall enough that the whole dialog — comments included — is in frame.
    await page.setViewportSize({ height: 2000, width: 1440 })
    await page.getByRole('dialog', { name: 'Task details' }).getByTestId('task-comment-composer').waitFor()
    await settled(page)
    await page.screenshot({ path: shot(name) })
    await page.close()
  }

  // Comments and attachments are immediate: post, upload, and see both land.
  {
    const page = await open(desktop, 'scenario=details')
    const dialog = await assertDetails(page)
    const composer = dialog.getByRole('textbox', { name: 'Comment' })
    await composer.click()
    await composer.pressSequentially('Shipped the memo fix.')
    await page.keyboard.press('Control+Enter')
    await dialog.getByText('Shipped the memo fix.').waitFor()
    const posted = (await calls(page)).find((call) => call.method === 'POST' && call.path.endsWith('/comments'))
    assert.equal(posted?.body?.body, 'Shipped the memo fix.')
    assert.equal(await composer.inputValue(), '', 'the composer cleared')

    await dialog.getByTestId('task-attachments-input').setInputFiles({
      buffer: Buffer.from('profiling notes'), mimeType: 'text/plain', name: 'notes.txt',
    })
    await dialog.getByTestId('task-attachments').locator('li[data-attachment-id]').nth(4).waitFor()
    const linked = (await calls(page)).find((call) => call.method === 'POST' && call.path.endsWith('/attachments'))
    assert.equal(linked?.body?.attachmentIds?.length, 1, 'the upload was linked to the ticket at once')
    await page.close()
  }

  // 02 — the description editor, with an image still uploading.
  {
    const page = await open(desktop, 'scenario=details')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    await dialog.getByTestId('task-description-read').click()
    const editor = dialog.getByRole('textbox', { name: 'Description' })
    await editor.waitFor()
    // The description's editor comes first; the comment composer carries its own.
    const descriptionEditor = dialog.locator('.admin-markdown-editor').first()
    await descriptionEditor.getByRole('toolbar', { name: 'Formatting' }).getByRole('button', { name: 'Image' }).waitFor()
    await dialog.getByRole('button', { name: 'Done' }).waitFor()
    uploads.hold = true
    await descriptionEditor.getByTestId('markdown-editor-image-input').setInputFiles({
      buffer: png, mimeType: 'image/png', name: 'flamegraph.png',
    })
    await descriptionEditor.locator('[data-uploading="true"]').waitFor()
    await settled(page)
    await page.screenshot({ path: shot('02-description-editing.png') })
    uploads.hold = false
    // Done returns to the excerpt and saves what is still waiting: there is no Save button.
    await editor.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Draft line.')
    await dialog.getByRole('button', { name: 'Done' }).click()
    assert.match(await dialog.getByTestId('task-description-read').innerText(), /Draft line\./)
    await page.waitForFunction(() => window.taskDialogCalls.some((call) => call.method === 'PATCH'))
    const described = (await calls(page)).filter((call) => call.method === 'PATCH')
    assert.equal(described.length, 1, 'one write for the description')
    assert.match(String(described[0].body.detail), /Draft line\./)
    assert.deepEqual(Object.keys(described[0].body), ['detail'], 'the description is written alone')
    assert.equal(await dialog.getByRole('button', { name: /^Save/ }).count(), 0, 'an open ticket has no Save button')
    await page.close()
  }

  // 03, 04, 05 — the token field.
  {
    const page = await open(desktop, 'scenario=details')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    await dialog.getByTestId('task-description-read').waitFor()
    const input = dialog.getByRole('combobox', { name: 'Labels' })
    await input.focus()
    const list = page.getByRole('listbox', { name: 'Labels' })
    await list.waitFor()
    const options = list.getByRole('option')
    assert.equal(await options.count(), 7, "every label of the ticket's board is listed")
    assert.equal(await list.getByText('Research', { exact: true }).count(), 0, "another board's labels are not")
    assert.ok(
      (await calls(page)).some((call) => call.method === 'GET' && call.path === `/api/projects/${PROJECT}/boards/${BOARD}/labels`),
      "the field reads the board's labels",
    )
    for (let index = 0; index < 4; index += 1) {
      assert.equal(await options.nth(index).getAttribute('aria-selected'), 'true', 'chosen labels come first')
    }
    const manage = page.getByRole('link', { name: 'Manage labels…' })
    assert.equal(await manage.getAttribute('href'), `/projects/${PROJECT}/boards/${BOARD}/settings?tab=labels`)
    await settled(page)
    await page.screenshot({ path: shot('03-labels-open.png') })

    await input.pressSequentially('perf')
    assert.equal(await options.count(), 2, 'one match and the create row')
    await list.getByRole('option', { name: 'Create label “perf”' }).waitFor()
    await settled(page)
    await page.screenshot({ path: shot('04-labels-filtered-create.png') })
    // Enter with no active row and no exact match creates it, and keeps focus.
    await page.keyboard.press('Enter')
    await dialog.locator('.admin-token-input').first().getByText('perf', { exact: true }).waitFor()
    const created = (await calls(page)).find((call) => call.method === 'POST' && call.path.endsWith('/labels'))
    assert.equal(created?.path, `/api/projects/${PROJECT}/boards/${BOARD}/labels`, "created on the ticket's board")
    assert.equal(created?.body?.name, 'perf')
    assert.match(String(created?.body?.color), /^#[0-9a-f]{6}$/)
    assert.equal(await input.inputValue(), '', 'the text cleared')
    assert.ok(await input.evaluate((node) => node === document.activeElement), 'focus stays in the field')
    await page.close()
  }
  {
    const page = await open(desktop, 'scenario=details')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    const input = dialog.getByRole('combobox', { name: 'Labels' })
    await input.focus()
    await page.getByRole('listbox', { name: 'Labels' }).waitFor()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Backspace')
    assert.equal(await dialog.locator('.admin-token-input-token[data-highlighted="true"]').count(), 1)
    await page.keyboard.press('Backspace')
    assert.deepEqual(await pillNames(dialog), ['Bug', 'Performance'])
    await settled(page)
    await page.screenshot({ path: shot('05-labels-keyboard.png') })
    // Escape closes the list and leaves the dialog open.
    await page.keyboard.press('Escape')
    await page.getByRole('listbox', { name: 'Labels' }).waitFor({ state: 'hidden' })
    await dialog.waitFor()
    // Each pick and each removal writes the set; the last write is the set shown.
    await page.waitForFunction(() => {
      const writes = window.taskDialogCalls.filter((call) => call.method === 'PATCH')
      return writes.at(-1)?.body?.labelIds?.length === 2
    })
    const saved = (await calls(page)).filter((call) => call.method === 'PATCH').at(-1)
    assert.deepEqual(saved.body.labelIds, [
      '50000000-0000-4000-8000-000000000001',
      '50000000-0000-4000-8000-000000000003',
    ], 'labelIds are written as they change')
    assert.deepEqual(Object.keys(saved.body), ['labelIds'], 'a label change writes the labels alone')
    await page.close()
  }

  // 06 — mirrored read-only: the source's labels are locked, Nessie's are not.
  {
    const page = await open(desktop, 'scenario=mirrored-readonly')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    await dialog.getByText(/Linear owns this task’s status, assignee,? and\s+title/).waitFor()
    const field = dialog.locator('.admin-token-input').first()
    await field.getByText('Bug', { exact: true }).waitFor()
    assert.equal(await field.getByRole('button', { name: 'Remove Bug' }).count(), 0, 'a source-owned pill is locked')
    assert.equal(await field.getByRole('button', { name: 'Remove Performance' }).count(), 1, 'a Nessie-only pill is not')
    assert.equal(await field.locator('[title="Linear owns this label"]').count(), 2)
    await dialog.getByText('This ticket mirrors Linear read-only. Comments stay in Nessie.').waitFor()
    await page.setViewportSize({ height: 2000, width: 1440 })
    await settled(page)
    await page.screenshot({ path: shot('06-mirrored-readonly.png') })
    await page.close()
  }

  // 07 — a viewer who may read the ticket and not change it.
  {
    const page = await open(desktop, 'scenario=viewer')
    const dialog = page.getByRole('dialog', { name: 'Task details' })
    await dialog.getByTestId('task-description-read').waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Edit description' }).count(), 0, 'no pencil')
    await dialog.getByTestId('task-description-read').click()
    await dialog.getByTestId('task-description-read').getByRole('heading').first().waitFor()
    assert.equal(await dialog.getByRole('toolbar', { name: 'Formatting' }).count(), 0, 'readers expand without editor')
    assert.equal(await dialog.getByRole('textbox', { name: 'Comment' }).count(), 0, 'no composer')
    assert.equal(await dialog.getByTestId('task-attachments').getByRole('button', { name: 'Upload file' }).count(), 0)
    assert.equal(await dialog.getByRole('button', { name: /^Remove / }).count(), 0, 'nothing removable')
    await assertRemovedRow(dialog.getByTestId('task-attachments'), { byName: 'Jana Nováková', reason: '“Superseded by v2”' })
    assert.equal(await dialog.getByRole('button', { name: 'New note' }).count(), 0, 'no document creation')
    assert.equal(await dialog.getByRole('button', { name: 'Comment actions' }).count(), 0)
    assert.ok(await dialog.getByRole('combobox', { name: 'Labels' }).isDisabled(), 'labels are read-only')
    await dialog.getByText('You can read this ticket but not comment on it.').waitFor()
    await page.setViewportSize({ height: 2000, width: 1440 })
    await settled(page)
    await page.screenshot({ path: shot('07-viewer-readonly.png') })
    await page.close()
  }

  // Create mode: the description rests compactly and opens the same editor.
  {
    const page = await open(desktop, 'scenario=create')
    const dialog = page.getByRole('dialog', { name: 'New task' })
    await dialog.getByTestId('task-description-read').waitFor()
    assert.equal(await dialog.getByRole('toolbar', { name: 'Formatting' }).count(), 0)
    await dialog.getByTestId('task-description-read').click()
    await dialog.getByRole('textbox', { name: 'Description' }).waitFor()
    assert.equal(await dialog.getByTestId('task-comments').count(), 0)
    assert.equal(await dialog.getByTestId('task-attachments').count(), 0)
    await page.close()
  }

  // 31–33 — the Create menu's Ticket: no project given, so the dialog asks
  // where the ticket goes, offers that board's labels, and remembers the
  // choice on this device for the next ticket.
  {
    const stored = `nessie.ticketDestination.${me.context.organizationId}.${PERSON}`
    const labelOptions = async (page, dialog) => {
      await dialog.getByRole('combobox', { name: 'Labels' }).focus()
      const list = page.getByRole('listbox', { name: 'Labels' })
      await list.waitFor()
      const names = await list.getByRole('option').allInnerTexts()
      await page.keyboard.press('Escape')
      await list.waitFor({ state: 'hidden' })
      return names
    }
    const page = await open(desktop, 'scenario=ticket')
    const dialog = page.getByRole('dialog', { name: 'New task' })
    const project = dialog.getByRole('combobox', { name: 'Project' })
    const boardField = dialog.getByRole('combobox', { name: 'Board' })
    await boardField.waitFor()
    assert.equal(await project.inputValue(), PROJECT, 'the first project is offered')
    assert.deepEqual(await project.locator('option').allInnerTexts(), ['Checkout', 'Research lab'])
    assert.deepEqual(await boardField.locator('option').allInnerTexts(), ['Engineering', 'Research'])
    assert.equal(await boardField.inputValue(), BOARD, "the project's default board is offered first")
    assert.equal((await labelOptions(page, dialog)).length, 7, "the default board's labels")
    await settled(page)
    await page.screenshot({ path: shot('31-ticket-destination.png') })

    await boardField.selectOption(OTHER_BOARD)
    assert.deepEqual(
      (await labelOptions(page, dialog)).map((name) => name.trim()),
      ['Research', 'Interview'],
      "the chosen board's labels, and only those",
    )
    assert.deepEqual(
      JSON.parse(await page.evaluate((key) => localStorage.getItem(key), stored)),
      { boardId: OTHER_BOARD, projectId: PROJECT },
      'the choice is kept for the next ticket',
    )
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Interview three checkout users')
    await dialog.getByRole('button', { name: 'Create task' }).click()
    await page.waitForFunction(() => window.taskDialogCreated)
    const created = (await calls(page)).find((call) => call.method === 'POST' && call.path === '/api/tasks')
    assert.equal(created?.body?.projectId, PROJECT)
    assert.equal(created?.body?.boardId, OTHER_BOARD, 'the ticket lands on the board the dialog showed')
    await page.close()

    // The next ticket starts where the last one went.
    const again = await open(desktop, 'scenario=ticket&keep=1')
    const next = again.getByRole('dialog', { name: 'New task' })
    const nextBoard = next.getByRole('combobox', { name: 'Board' })
    await nextBoard.waitFor()
    // The session restores before the stored choice can be read as this person's.
    await again.waitForFunction(
      (board) => [...document.querySelectorAll('[role="dialog"] select')].some((node) => node.value === board),
      OTHER_BOARD,
    )
    assert.equal(await next.getByRole('combobox', { name: 'Project' }).inputValue(), PROJECT)
    assert.equal(await nextBoard.inputValue(), OTHER_BOARD, 'the remembered board is preselected')
    assert.equal(await next.getByRole('textbox', { name: 'Title' }).inputValue(), '', 'the sent ticket left no draft')
    await settled(again)
    await again.screenshot({ path: shot('32-ticket-remembered.png') })

    // A project with one board names no board decision.
    await next.getByRole('combobox', { name: 'Project' }).selectOption(OTHER_PROJECT)
    await nextBoard.waitFor({ state: 'detached' })
    assert.deepEqual(
      JSON.parse(await again.evaluate((key) => localStorage.getItem(key), stored)),
      { boardId: null, projectId: OTHER_PROJECT },
      "a new project starts on its own default board",
    )
    await settled(again)
    await again.screenshot({ path: shot('33-ticket-single-board.png') })
    await again.close()
  }

  // 34 — Ticket on a phone: where it goes, first in the meta group.
  {
    const phoneTicket = await browser.newContext({
      hasTouch: true, isMobile: true, viewport: { height: 812, width: 375 },
    })
    await routeBytes(phoneTicket)
    const page = await open(phoneTicket, 'scenario=ticket')
    const dialog = page.getByRole('dialog', { name: 'New task' })
    await dialog.getByRole('combobox', { name: 'Board' }).waitFor()
    const destination = await box(dialog.getByRole('combobox', { name: 'Project' }))
    const priority = await box(dialog.locator('.task-dialog-meta').getByText('Priority', { exact: true }))
    assert.ok(destination.y < priority.y, 'project and board come before the fields that depend on them')
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(scroll <= 375, `no sideways scroll on a phone (${scroll})`)
    await dialog.getByRole('combobox', { name: 'Project' }).scrollIntoViewIfNeeded()
    await settled(page)
    await page.screenshot({ path: shot('34-phone-ticket.png') })
    await phoneTicket.close()
  }

}
