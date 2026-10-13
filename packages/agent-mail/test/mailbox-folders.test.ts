import assert from 'node:assert/strict'
import test from 'node:test'
import { mailboxFoldersFromList } from '../src/mailbox-folders.js'
const row = (text: string, literal?: string) => ({ text, literals: literal ? [Buffer.from(literal)] : [] })
test('LIST keeps real selectable folder identities and special-use exclusion flags', () => {
  assert.deepEqual(mailboxFoldersFromList([
    row('* LIST (\\Noselect) "/" "Parent"'), row('* LIST (\\HasNoChildren) "/" "INBOX"'),
    row('* LIST (\\Junk) "/" "Unwanted mail"'), row('* LIST (\\Trash) "/" "Deleted"'),
    row('* LIST (\\Sent) "/" "Odeslaná pošta"'), row('* LIST () NIL "Junk projects"'),
  ]), [
    { id: 'INBOX', name: 'INBOX', excluded: false },
    { id: 'Unwanted mail', name: 'Unwanted mail', excluded: true },
    { id: 'Deleted', name: 'Deleted', excluded: true },
    { id: 'Odeslaná pošta', name: 'Odeslaná pošta', excluded: true },
    { id: 'Junk projects', name: 'Junk projects', excluded: false },
  ])
})
test('quoted, literal and modified UTF-7 names retain exact wire identities', () => {
  assert.deepEqual(mailboxFoldersFromList([
    row('* LIST () "/" "Sales \\"EU\\""'), row('* LIST () "/" ', 'Provider literal'),
    row('* LIST () "/" "&U,BTFw-"'), row('* LIST () "/" "A&-B"'),
  ]), [
    { id: 'Sales "EU"', name: 'Sales "EU"', excluded: false },
    { id: 'Provider literal', name: 'Provider literal', excluded: false },
    { id: '&U,BTFw-', name: '台北', excluded: false },
    { id: 'A&-B', name: 'A&B', excluded: false },
  ])
})
