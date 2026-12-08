import assert from 'node:assert/strict'
import test from 'node:test'

import type { ImapPart } from '../src/imap.js'
import { ImapError } from '../src/imap.js'
import { parseImapBodyStructure } from '../src/imap-bodystructure.js'
import { buildCriteria } from '../src/mailbox-client.js'
import { normalizedMailboxFoldersFromSession } from '../src/mailbox-folders.js'
import { buildOutboundMime } from '../src/mime.js'
import { sanitizeComposedEmailHtml } from '../src/sanitize-html.js'

const session = (list: string[]) => ({
  capabilities: async () => new Set(['SPECIAL-USE']),
  run: async (parts: ImapPart[]) => {
    if (String(parts[0]).startsWith('LIST')) {
      return { text: 'OK', untagged: list.map((text) => ({ text, literals: [] })) }
    }
    const folder = (parts[1] as { literal: string }).literal
    if (folder === 'Broken') throw new ImapError('NO', 'protocol')
    return { text: 'OK', untagged: [{ text: `* STATUS "${folder}" (MESSAGES 9 UNSEEN 2)`, literals: [] }] }
  },
})

test('folders take advertised roles first, then conventional names, with counts where selectable', async () => {
  const folders = await normalizedMailboxFoldersFromSession(session([
    '* LIST (\\Noselect) "/" "[Gmail]"', '* LIST () "/" "Projects/Archive"', '* LIST () "/" "INBOX"',
    '* LIST (\\Sent) "/" "Odchozí"', '* LIST () "/" "Sent"', '* LIST () "." "INBOX.Drafts"',
    '* LIST () "/" "Sent Items"', '* LIST () "/" "[Gmail]/Bin"', '* LIST (\\Junk) "/" "Junk"',
    '* LIST () "/" "Broken"',
  ]))
  const roles = Object.fromEntries(folders.map((folder) => [folder.id, folder.role]))
  assert.deepEqual(roles, {
    INBOX: 'inbox', 'INBOX.Drafts': 'drafts', 'Odchozí': 'sent', Junk: 'junk', '[Gmail]/Bin': 'trash',
    '[Gmail]': 'custom', 'Projects/Archive': 'custom', Sent: 'custom', 'Sent Items': 'custom', Broken: 'custom',
  })
  assert.deepEqual(folders[0], {
    id: 'INBOX', name: 'INBOX', role: 'inbox', selectable: true, unreadCount: 2, totalCount: 9,
  })
  assert.deepEqual(folders.find((folder) => folder.id === '[Gmail]'),
    { id: '[Gmail]', name: '[Gmail]', role: 'custom', selectable: false, unreadCount: 0 })
  assert.equal(folders.find((folder) => folder.id === 'Broken')?.totalCount, undefined)
})

test('extended search filters keep every caller value inside a literal', () => {
  const hostile = 'x\r\nn9 DELETE INBOX'
  assert.deepEqual(buildCriteria({
    flaggedOnly: true, from: hostile, to: 'Žofie', since: new Date('2026-01-02T00:00:00Z'),
    before: new Date('2026-02-03T00:00:00Z'), limit: 10,
  }), [
    'FLAGGED', ' ', 'FROM ', { literal: hostile }, ' ', 'TO ', { literal: 'Žofie' },
    ' ', 'SINCE 02-Jan-2026', ' ', 'BEFORE 03-Feb-2026',
  ])
  assert.throws(() => buildCriteria({ before: new Date('nonsense'), limit: 10 }), /invalid/)
})

test('BODYSTRUCTURE reports Content-ID and inline disposition', () => {
  const [part] = parseImapBodyStructure('* 1 FETCH (BODYSTRUCTURE ("IMAGE" "PNG" ("NAME" "logo.png") '
    + '"<logo@nessie>" NIL "BASE64" 10 NIL ("INLINE" ("FILENAME" "logo.png")) NIL NIL))')
  assert.equal(part?.contentId, 'logo@nessie')
  assert.equal(part?.inline, true)
})

test('composed rich HTML loses scripts and handlers, keeps cid pictures, and travels beside its text', () => {
  const html = sanitizeComposedEmailHtml('<style>p{color:red}</style><p onclick="x()">Ahoj</p>'
    + '<script>steal()</script><a href="javascript:x()">no</a><img src="cid:logo@nessie" onerror="x()">'
    + '<img src="https://example.test/a.png">')
  assert.doesNotMatch(html, /script|onclick|onerror|javascript:|steal|x-nessie-email/)
  assert.match(html, /src="cid:logo@nessie"/)
  assert.match(html, /src="https:\/\/example\.test\/a\.png"/)
  assert.match(html, /^<style>/)
  const mime = buildOutboundMime({
    fromAddress: 'me@example.test', to: ['you@example.test'], subject: 'Hi', text: 'Ahoj', html,
    messageId: 'one@example.test',
    inlineImages: [{ contentId: 'logo@nessie', filename: 'logo.png', contentType: 'image/png', content: Buffer.from('x') }],
  })
  assert.match(mime, /multipart\/related; type="multipart\/alternative"/)
  assert.match(mime, /Content-Type: text\/plain/)
  assert.match(mime, /Content-Type: text\/html/)
  assert.match(mime, /Content-ID: <logo@nessie>/)
})
