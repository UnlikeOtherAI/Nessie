import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeMailboxFolderBaselines } from '../src/mailbox-folder-baselines.js'

const before = { messagesVisible: 3, uidNext: 4, uidValidity: 10 }
const after = { ...before, messagesVisible: 4, uidNext: 5 }

test('settings save cannot rewind a concurrently established folder arrival cursor', () => {
  const current = { Requests: { ownershipRevision: 2, status: after } }
  assert.deepEqual(mergeMailboxFolderBaselines(current, { Requests: before, New: before, INBOX: before }, 2), {
    ...current, New: { ownershipRevision: 2, status: before },
  })
})

test('new ownership baselines replace prior captures and malformed stored state', () => {
  assert.deepEqual(mergeMailboxFolderBaselines({ Requests: { ownershipRevision: 1, status: after } },
    { Requests: before }, 2), {
    Requests: { ownershipRevision: 2, status: before },
  })
  assert.deepEqual(mergeMailboxFolderBaselines({ malformed: true }, { Requests: before }, 2), {
    Requests: { ownershipRevision: 2, status: before },
  })
})
