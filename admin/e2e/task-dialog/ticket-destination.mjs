import assert from 'node:assert/strict'
import { MeResponseSchema } from '@nessie/schemas'

const profile = teamId => MeResponseSchema.parse({
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: {
    bootstrapMode: false, channelId: null, organizationId: '10000000-0000-4000-8000-000000000001',
    projectId: '10000000-0000-4000-8000-000000000002', teamId,
  },
  session: { issuedAt: '2026-09-20T09:00:00.000Z', sessionId: '90000000-0000-4000-8000-000000000001' },
  user: {
    displayName: 'Ondřej Rafaj', email: 'ondrej@example.test', id: '20000000-0000-4000-8000-000000000001',
    roleIds: ['owner'],
  },
})
const first = profile('90000000-0000-4000-8000-000000000002')
const sibling = profile('90000000-0000-4000-8000-000000000003')
const key = ({ context, user }) => `nessie.ticketDestination.${context.organizationId}.${context.teamId}.${user.id}`

export const destinationKey = key(first)
export const taskDialogProfile = url => new URL(url).searchParams.get('team') === 'sibling' ? sibling : first

// A board can be shared across teams. Both offer the same boards to the same
// person, so visibility filtering alone cannot isolate their preferences.
export const checkSiblingDestination = async (page, { board, otherBoard, project, otherProject }) => {
  await page.locator(`[data-ticket-team="${sibling.context.teamId}"]`).waitFor({ state: 'attached' })
  const dialog = page.getByRole('dialog', { name: 'New task' })
  const field = dialog.getByRole('combobox', { name: 'Board' })
  await field.waitFor()
  assert.equal(await field.inputValue(), board, 'a sibling team starts on its own default')
  await dialog.getByRole('combobox', { name: 'Project' }).selectOption(otherProject)
  await field.waitFor({ state: 'detached' })
  const read = async storageKey => JSON.parse(await page.evaluate(k => localStorage.getItem(k), storageKey))
  assert.deepEqual(await read(key(sibling)), { boardId: null, projectId: otherProject })
  assert.deepEqual(await read(destinationKey), { boardId: otherBoard, projectId: project })
  await page.close()
}

export const checkDraftDestination = async (open, context, board, otherBoard) => {
  const ticket = async query => {
    const page = await open(context, `scenario=ticket${query}`)
    await page.locator(`[data-ticket-team="${first.context.teamId}"]`).waitFor({ state: 'attached' })
    const dialog = page.getByRole('dialog', { name: 'New task' })
    const chooseLabel = async (name, beforeFocus = false) => {
      const labels = dialog.getByRole('combobox', { name: 'Labels', disabled: false })
      const list = page.getByRole('listbox', { name: 'Labels' })
      const title = dialog.getByRole('textbox', { name: 'Title' })
      if (beforeFocus) {
        await title.focus()
        await labels.evaluate((node, text) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, text)
          node.dispatchEvent(new Event('input', { bubbles: true }))
        }, name)
        await list.waitFor()
        assert.ok(await title.evaluate(node => node === document.activeElement), 'search alone does not take focus')
      } else await labels.press('ArrowDown')
      await list.getByRole('option', { name, exact: true }).click()
      await dialog.getByRole('button', { name: `Remove ${name}`, exact: true }).waitFor()
      assert.equal(await labels.getAttribute('aria-expanded'), 'true', 'another label can be chosen')
      assert.ok(await labels.evaluate(node => node === document.activeElement), 'selection focuses the label field')
      if (beforeFocus) {
        // An assistive click need not transfer focus or send pointerdown.
        assert.ok(await title.evaluate(node => {
          let activated = false
          node.addEventListener('click', () => { activated = true }, { once: true })
          node.click()
          return activated
        }), 'the activation reaches Title')
        await list.waitFor({ state: 'hidden' })
        assert.equal(await labels.getAttribute('aria-expanded'), 'false')
        await labels.press('ArrowDown')
        await list.getByRole('option', { name, exact: true, selected: true }).waitFor()
      }
      await title.focus()
      await list.waitFor({ state: 'hidden' })
      assert.equal(await labels.getAttribute('aria-expanded'), 'false')
      assert.ok(await title.evaluate(node => node === document.activeElement), 'Title keeps focus outside the picker')
    }
    return { page, dialog, chooseLabel }
  }
  const title = 'Schedule a checkout interview'
  const start = await ticket('')
  await start.dialog.getByRole('combobox', { name: 'Board' }).selectOption(otherBoard)
  await start.dialog.getByRole('textbox', { name: 'Title' }).fill(title)
  await start.chooseLabel('Interview')
  await start.page.waitForFunction(name => Object.entries(localStorage).some(([key, value]) => {
    if (!key.endsWith(':draft:task:new:global')) return false
    const draft = JSON.parse(value)
    return draft.title === name && draft.labelIds.length === 1
  }), title)
  await start.page.close()

  const same = await ticket('&keep=1')
  await same.dialog.getByRole('button', { name: 'Remove Interview', exact: true }).waitFor()
  assert.equal(await same.dialog.getByRole('combobox', { name: 'Board' }).inputValue(), otherBoard)
  await same.page.close()

  const retired = await ticket('&keep=1&retiredInterview=1')
  const unavailable = retired.dialog.getByRole('button', { name: 'Remove Unavailable label', exact: true })
  await unavailable.click()
  await unavailable.waitFor({ state: 'detached' })
  await retired.chooseLabel('Research', true)
  await retired.page.waitForFunction(() => Object.entries(localStorage).some(([key, value]) =>
    key.endsWith(':draft:task:new:global') && JSON.parse(value).labelIds.join() === '50000000-0000-4000-8000-000000000008'))
  assert.equal(await retired.dialog.getByRole('textbox', { name: 'Title' }).inputValue(), title)
  await retired.page.close()

  const moved = await ticket('&keep=1&archivedResearch=1')
  await moved.chooseLabel('Bug')
  assert.equal(await moved.dialog.getByRole('combobox', { name: 'Board' }).count(), 0)
  assert.equal(await moved.dialog.getByRole('textbox', { name: 'Title' }).inputValue(), title)
  const submit = moved.dialog.getByRole('button', { name: 'Create task' })
  assert.ok(await submit.isEnabled(), 'the fallback board accepts the restored title and its new label')
  await submit.click()
  await moved.page.waitForFunction(() => window.taskDialogCreated)
  const creates = await moved.page.evaluate(() => window.taskDialogCalls.filter(call =>
    call.method === 'POST' && call.path === '/api/v1/tasks'))
  assert.deepEqual(creates.map(({ body }) => [body.boardId, body.labelIds]),
    [[board, ['50000000-0000-4000-8000-000000000001']]], 'only the new board’s label is sent')
  await moved.page.close()
}

export const checkDestinationRetry = async (open, context, projectId, boardId) => {
  for (const [missing, message] of [
    ['projects', 'Projects could not be loaded.'],
    ['boards', 'This project’s boards could not be loaded.'],
  ]) {
    const page = await open(context, `scenario=ticket&destination=${missing}`)
    const dialog = page.getByRole('dialog', { name: 'New task' })
    const alert = dialog.getByRole('alert').filter({ hasText: message })
    const title = dialog.getByRole('textbox', { name: 'Title' })
    const submit = dialog.getByRole('button', { name: 'Create task' })
    const text = `Recover ${missing} without losing this ticket`
    await alert.waitFor()
    await title.fill(text)
    assert.ok(await submit.isDisabled(), 'a title alone cannot submit into an unknown destination')
    await title.press('Enter')
    assert.equal(await page.evaluate(() => window.taskDialogCalls.filter(call => call.method === 'POST').length), 0)
    await alert.getByRole('button', { name: 'Retry', exact: true }).click()
    await alert.waitFor({ state: 'detached' })
    await dialog.getByRole('combobox', { name: 'Board' }).selectOption(boardId)
    assert.equal(await title.inputValue(), text)
    const path = missing === 'projects' ? '/api/v1/tasks/projects' : `/api/v1/tasks/projects/${projectId}/boards`
    const reads = await page.evaluate(url => window.taskDialogCalls.filter(call =>
      call.path === url && call.method === 'GET'), path)
    assert.equal(reads.length, 2, 'one failed destination read and one retry')
    await submit.click()
    await page.waitForFunction(() => window.taskDialogCreated)
    const calls = await page.evaluate(() => window.taskDialogCalls)
    const posts = calls.filter(call => call.path === '/api/v1/tasks' && call.method === 'POST')
    assert.deepEqual(posts.map(({ body }) => [body.title, body.projectId, body.boardId]), [[text, projectId, boardId]])
    await page.close()
  }
}
