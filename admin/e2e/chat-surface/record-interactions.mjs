import assert from 'node:assert/strict'
import { call } from '../navigation/lib/seed.mjs'

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const at = (path, method = 'GET') => response =>
  new URL(response.url()).pathname === path && response.request().method() === method

export async function compareTickets(page, card, { listed, tickets }, { token, threadId }) {
  const [first, second, other] = listed
  const messages = `/api/v1/messaging/threads/${threadId}/messages`
  const sends = []
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === messages) sends.push(request.postDataJSON())
  })
  const select = task => card.getByRole('checkbox', { name: 'Shortlist ' + task.title, exact: true })
  await button(card, 'Compare tickets').click()
  await select(first).check()
  await select(second).check()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await select(first).waitFor()
  assert.equal(await select(first).isChecked(), true)
  assert.equal(await select(second).isChecked(), true)
  assert.equal(await select(other).isChecked(), false)
  await card.getByRole('checkbox', { name: 'Shortlist only' }).check()
  assert.equal(await card.getByRole('listitem').count(), 2)

  const priority = card.getByRole('combobox', { name: 'Priority for ' + first.title, exact: true })
  const path = `/api/v1/tasks/${first.id}/priority`
  await priority.selectOption('urgent')
  // Hold only the first outgoing Save. Both writes and the refetch reach the API.
  const release = Promise.withResolvers()
  await page.route(url => url.pathname === path, async route => {
    await release.promise
    await route.continue()
  }, { times: 1 })
  let newer
  const [conflict] = await Promise.all([
    page.waitForResponse(at(path, 'POST')),
    (async () => {
      try {
        const [stale] = await Promise.all([
          page.waitForRequest(request => new URL(request.url()).pathname === path && request.method() === 'POST'),
          button(card, 'Save').click(),
        ])
        assert.deepEqual(stale.postDataJSON(), {
          expectedRevision: first.updatedAt, expectedPriority: 'medium', priority: 'urgent',
        })
        newer = await call(path, { token, method: 'POST', body: {
          expectedRevision: first.updatedAt, expectedPriority: 'medium', priority: 'low',
        } })
      } finally {
        release.resolve()
      }
    })(),
  ])
  assert.equal(conflict.status(), 409)
  assert.equal((await conflict.json()).error.code, 'TASK_REVISION_CHANGED')
  await card.getByText('Current priority is Low. Your choice is Urgent.', { exact: true }).waitFor()
  assert.equal(await priority.inputValue(), 'urgent')
  const [saved] = await Promise.all([
    page.waitForResponse(at(path, 'POST')), button(card, 'Apply to updated ticket').click(),
  ])
  assert.deepEqual(saved.request().postDataJSON(), {
    expectedRevision: newer.updatedAt, expectedPriority: 'low', priority: 'urgent',
  })
  assert.equal(saved.status(), 200)
  const [persisted] = await call('/api/v1/tasks?ids=' + first.id, { token })
  assert.equal(persisted.priority, 'urgent')

  assert.deepEqual(sends, [], 'selection, reload and priority changes must not post to chat')
  const [sent] = await Promise.all([page.waitForResponse(at(messages, 'POST')), button(card, 'Send shortlist').click()])
  assert.ok(sent.ok(), 'the shortlist message was accepted')
  assert.equal(sends.length, 1)
  assert.deepEqual(Object.keys(sends[0]).sort(), ['clientMessageId', 'content', 'rootMessageId', 'ticketReference'])
  assert.equal(sends[0].rootMessageId, tickets.id)
  assert.equal(sends[0].ticketReference.messageId, tickets.id)
  assert.equal(sends[0].ticketReference.action, 'send')
  assert.deepEqual([...sends[0].ticketReference.taskIds].sort(), [first.id, second.id].sort())
  const expected = 'My shortlist: ' + [first.id, second.id].sort().join(', ')
  assert.equal(sends[0].content, expected)
  const { id } = (await sent.json()).data.message
  const { message } = await call(messages + '/' + id, { token })
  assert.equal(message.content, expected)
  assert.equal(message.role, 'user')
}

export async function openDocuments(page, card, { pages, documents, revoke }, token) {
  const chat = page.url()
  const path = `/api/v1/messaging/messages/${documents.id}/reference-list`
  const last = pages.at(-1)
  const sixth = pages[5]
  const openLast = card.getByRole('button', { name: last.title, exact: true })
  await button(card, 'Next page').click()
  await card.getByText('Page 2 of 2').waitFor()
  await openLast.waitFor()
  const [list, detail] = await Promise.all([
    page.waitForResponse(response => at(path)(response) && !new URL(response.url()).search),
    page.waitForResponse(response => at(path)(response) && new URL(response.url()).searchParams.get('item') === last.id),
    openLast.click(),
  ])
  assert.deepEqual((await list.json()).data, pages, 'visible titles and their authorized scope, in source order')
  assert.equal(detail.status(), 200)
  assert.match(detail.headers()['cache-control'], /no-store/)
  const dialog = page.getByRole('dialog', { name: last.title })
  await dialog.getByText('Press run instructions for sheet 7.', { exact: true }).waitFor()
  assert.equal(page.url(), chat)

  const openDialog = page.getByRole('dialog')
  await revoke()
  await openDialog.getByText('Press run instructions for sheet 7.', { exact: true })
    .waitFor({ state: 'hidden', timeout: 45_000 })
  await openDialog.getByRole('status').waitFor()
  const [refreshed] = await Promise.all([
    page.waitForResponse(response => at(path)(response) && !new URL(response.url()).search),
    button(openDialog, 'Close').click(),
  ])
  assert.deepEqual((await refreshed.json()).data, pages.slice(0, -1))
  await dialog.waitFor({ state: 'hidden' })
  await openLast.waitFor({ state: 'detached' })
  await card.getByText('Page 2 of 2').waitFor()
  assert.equal(await card.getByRole('listitem').count(), 1)
  await assert.rejects(call(path + '?item=' + last.id, { token }), /404.*NOT_FOUND/)
  await button(card, sixth.title).click()
  const remaining = page.getByRole('dialog', { name: sixth.title })
  await remaining.getByText('Press run instructions for sheet 6.', { exact: true }).waitFor()
  await button(remaining, 'Close').click()
  await remaining.waitFor({ state: 'hidden' })
  await button(card, sixth.title).waitFor()
  assert.equal(page.url(), chat)
}
