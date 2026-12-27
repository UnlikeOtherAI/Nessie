import assert from 'node:assert/strict'
import test from 'node:test'

import type { ConnectedMailAccountRecord } from '@nessie/schemas'

import { newMailAddress, unreadToggle } from '../src/components/features/connected-mail/connected-mail-page-helpers'

const mailbox = (id: string, canCompose: boolean, status = 'active') =>
  ({ id, source: 'mailbox', canRead: true, canCompose, status }) as unknown as ConnectedMailAccountRecord

const readOnly = mailbox('read-only', false)
const broken = mailbox('broken', true, 'needs_reauthorization')
const writable = mailbox('writable', true)
const open = (accountId: string) => ({ accountId, folder: 'INBOX', source: 'mailbox' as const })

test('All Inboxes does not start a new email from a read-only mailbox', () => {
  const accounts = [readOnly, broken, writable]
  assert.deepEqual(newMailAddress({ accounts, isAllInboxes: true, open: open('read-only') }),
    { accountId: 'writable', source: 'mailbox' })
  assert.deepEqual(newMailAddress({ accounts, isAllInboxes: true, open: open('writable') }), open('writable'))
  assert.equal(newMailAddress({ accounts: [readOnly], isAllInboxes: true, open: open('read-only') }), null)
})

test('one read-only mailbox offers no new email from another', () => {
  assert.equal(newMailAddress({ accounts: [readOnly, writable], isAllInboxes: false, open: open('read-only') }), null)
})

test('the read/unread key marks an all-read selection unread and any other read', () => {
  assert.equal(unreadToggle([{ unread: false }, { unread: false }]), 'mark_unread')
  assert.equal(unreadToggle([{ unread: false }, { unread: true }]), 'mark_read')
  assert.equal(unreadToggle([{ unread: true }]), 'mark_read')
})
