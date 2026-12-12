import assert from 'node:assert/strict'
import test from 'node:test'
import { archiveSignInDocumentHref, teamArchiveReceiptBasename } from '../src/lib/team-archive'

test('the receipt is reachable outside retired team admission, including a prefixed browser address', () => {
  assert.equal(teamArchiveReceiptBasename('/team-archived'), '/')
  assert.equal(teamArchiveReceiptBasename('/design/team-archived'), '/design')
  assert.equal(teamArchiveReceiptBasename('/design/admin/advanced/tools?source=danger'), null)
})
test('sign-in leaves an archived browser team without moving native shells or the shared origin', () => {
  const input = { canonicalOrigin: 'https://nessie.example', currentOrigin: 'https://studio.nessie.example', teamPrefix: '/design', native: false }
  assert.equal(archiveSignInDocumentHref(input), 'https://nessie.example/login')
  assert.equal(archiveSignInDocumentHref({ ...input, currentOrigin: 'https://nessie.example' }), 'https://nessie.example/login')
  assert.equal(archiveSignInDocumentHref({ ...input, currentOrigin: 'https://nessie.example', teamPrefix: '' }), null)
  assert.equal(archiveSignInDocumentHref({ ...input, native: true }), null)
  assert.equal(archiveSignInDocumentHref({ ...input, canonicalOrigin: 'javascript:alert(1)' }), null)
})
