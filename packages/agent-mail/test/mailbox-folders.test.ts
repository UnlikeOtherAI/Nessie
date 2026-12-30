import assert from 'node:assert/strict'
import test from 'node:test'
import { mailboxFoldersFromList, mailboxFoldersFromSession } from '../src/mailbox-folders.js'
import type { ImapPart } from '../src/imap.js'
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

for (const advertised of [true, false]) test(`folder discovery requests only advertised special-use roles: ${advertised}`,
  async () => {
    const commands: ImapPart[][] = []
    const folders = await mailboxFoldersFromSession({
      capabilities: async () => new Set(advertised ? ['IMAP4rev1', 'SPECIAL-USE'] : ['IMAP4rev1']),
      run: async (parts) => {
        commands.push(parts)
        return { text: 'OK', untagged: [row('* LIST (\\Sent) "/" "Odeslaná pošta"')] }
      },
    })
    assert.deepEqual(commands, [['LIST ', { literal: '' }, ' ', { literal: '*' },
      ...(advertised ? [' RETURN (SPECIAL-USE)'] : [])]])
    assert.deepEqual(folders, [{ id: 'Odeslaná pošta', name: 'Odeslaná pošta', excluded: true }])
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
test('a Sent folder with no special-use flag is still not a place new mail arrives in', () => {
  const excluded = mailboxFoldersFromList([
    row('* LIST () "." "INBOX"'), row('* LIST () "." "INBOX.Sent"'), row('* LIST () "." "INBOX.Projects"'),
  ]).filter((folder) => folder.excluded).map((folder) => folder.id)
  assert.deepEqual(excluded, ['INBOX.Sent'])
})
