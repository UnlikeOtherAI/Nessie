import assert from 'node:assert/strict'
import test from 'node:test'

import { ConnectedMailFolderSchema } from '@nessie/schemas'

import { GmailApiError } from '../src/errors.js'
import { listGmailFolders, organiseGmailThreads, type GmailOrganiseInput } from '../src/gmail/organise.js'

const response = (body: unknown, status = 200) => ({
  json: async () => body,
  ok: status < 300,
  status,
  text: async () => JSON.stringify(body),
})

const recorder = (answer: (url: string) => ReturnType<typeof response> = () => response({})) => {
  const calls: Array<{ method: string; path: string; body?: unknown }> = []
  const fetchImpl = async (url: string, init?: { method?: string; body?: unknown }) => {
    calls.push({
      method: init?.method ?? 'GET',
      path: url.slice(url.indexOf('/users/me/') + '/users/me/'.length),
      ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}),
    })
    return answer(url)
  }
  return { calls, fetchImpl }
}

test('labels become folders with roles, counts and a synthetic Archive', async () => {
  const f = recorder((url) => {
    if (url.endsWith('/labels')) {
      return response({ labels: [
        { id: 'Label_2', name: 'Faktury', type: 'user' }, { id: 'UNREAD', type: 'system' },
        { id: 'CATEGORY_SOCIAL', type: 'system' }, { id: 'TRASH', type: 'system' }, { id: 'SPAM', type: 'system' },
        { id: 'INBOX', type: 'system' }, { id: 'STARRED', type: 'system' }, { id: 'DRAFT', type: 'system' },
        { id: 'SENT', type: 'system' },
      ] })
    }
    if (url.endsWith('/labels/INBOX')) return response({ threadsUnread: 3, threadsTotal: 12, messagesUnread: 9 })
    if (url.endsWith('/labels/Label_2')) return response({ messagesUnread: 2, messagesTotal: 4 })
    return response({})
  })
  const folders = await listGmailFolders(f.fetchImpl, 'token')
  assert.deepEqual(folders.map((folder) => [folder.id, folder.role]), [
    ['INBOX', 'inbox'], ['STARRED', 'flagged'], ['DRAFT', 'drafts'], ['SENT', 'sent'], ['archive', 'archive'],
    ['SPAM', 'junk'], ['TRASH', 'trash'], ['Label_2', 'custom'],
  ])
  assert.equal(folders[0]!.unreadCount, 3)
  assert.equal(folders[0]!.totalCount, 12)
  assert.deepEqual([folders.at(-1)!.unreadCount, folders.at(-1)!.totalCount], [2, 4])
  for (const folder of folders) ConnectedMailFolderSchema.parse(folder)
})

const modify = (add: string[], remove: string[]) => ({
  method: 'POST', path: 'threads/t1/modify', body: { addLabelIds: add, removeLabelIds: remove },
})

for (const [name, input, expected] of [
  ['mark_read', { action: 'mark_read' }, [modify([], ['UNREAD'])]],
  ['mark_unread', { action: 'mark_unread' }, [modify(['UNREAD'], [])]],
  ['flag', { action: 'flag' }, [modify(['STARRED'], [])]],
  ['unflag', { action: 'unflag' }, [modify([], ['STARRED'])]],
  ['archive', { action: 'archive' }, [modify([], ['INBOX'])]],
  ['trash', { action: 'trash' }, [{ method: 'POST', path: 'threads/t1/trash' }]],
  ['move between labels', { action: 'move', folder: 'Label_1', targetFolder: 'Label_2' },
    [modify(['Label_2'], ['INBOX', 'Label_1'])]],
  ['move to inbox from trash', { action: 'move', folder: 'trash', targetFolder: 'inbox' },
    [{ method: 'POST', path: 'threads/t1/untrash' }, modify(['INBOX'], [])]],
  ['labels', { action: 'labels', addLabelIds: ['Label_2'], removeLabelIds: ['Label_1'] },
    [modify(['Label_2'], ['Label_1'])]],
] as const) test(`organise: ${name}`, async () => {
  const f = recorder()
  const result = await organiseGmailThreads(f.fetchImpl, 'token',
    { threadIds: ['t1'], ...input } as unknown as GmailOrganiseInput)
  assert.deepEqual(f.calls, expected)
  assert.deepEqual(result, { updatedCount: 1, threadIds: ['t1'], failedThreadIds: [] })
})

test('organise refuses impossible requests before any call', async () => {
  const f = recorder()
  for (const input of [
    { action: 'move' }, { action: 'move', targetFolder: 'sent' }, { action: 'move', targetFolder: 'a b' },
    { action: 'labels' }, { action: 'labels', addLabelIds: ['TRASH'] },
  ]) {
    await assert.rejects(organiseGmailThreads(f.fetchImpl, 'token',
      { threadIds: ['t1'], ...input } as GmailOrganiseInput))
  }
  await assert.rejects(organiseGmailThreads(f.fetchImpl, 'token', { threadIds: [], action: 'flag' }))
  assert.equal(f.calls.length, 0)
})

test('organise is bounded, names partial failures and throws a refused credential', async () => {
  const threadIds = Array.from({ length: 10 }, (_, index) => `t${index}`)
  let active = 0
  let peak = 0
  const partial = await organiseGmailThreads(async (url) => {
    active += 1
    peak = Math.max(peak, active)
    await new Promise((resolve) => setImmediate(resolve))
    active -= 1
    return url.includes('/t3/') ? response({ error: {} }, 404) : response({})
  }, 'token', { threadIds, action: 'flag' })
  assert.ok(peak <= 4)
  assert.deepEqual(partial.failedThreadIds, ['t3'])
  assert.equal(partial.updatedCount, 9)
  await assert.rejects(organiseGmailThreads(async () => response({ error: {} }, 401), 'token',
    { threadIds, action: 'flag' }), (error: unknown) => error instanceof GmailApiError && error.status === 401)
})
