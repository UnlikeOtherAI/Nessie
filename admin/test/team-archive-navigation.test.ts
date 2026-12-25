import assert from 'node:assert/strict'
import test from 'node:test'
import {
  archiveSignInDocumentHref, requestTeamArchive, teamArchiveReceiptBasename, teamArchiveSettled,
} from '../src/lib/team-archive'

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

const pending = { ticket: 'ticket', teamId: 'team-1', teamName: 'Design', userId: 'ada' }
const receipt = (status: 'STOPPING_BILLING' | 'ARCHIVED') => ({
  id: '7a0d3c1e-0c52-4b43-8a3e-2f0a5f1f9f10', status, access_stopped: true, billing_stopped: status === 'ARCHIVED',
  deletion_held: true, permanently_deleted: false,
})

/** The receipts the server gives, one for each read. Null is a 404: nothing was archived. */
const answering = (t: { after(end: () => void): void }, submit: number, receipts: (object | null)[]) => {
  const asked: string[] = []
  const real = globalThis.fetch
  t.after(() => { globalThis.fetch = real })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input), 'https://nessie.example')
    asked.push(pathname)
    if (!pathname.endsWith('/receipt')) return new Response('{}', { status: submit })
    const next = receipts.shift()
    return next ? Response.json({ data: next }) : new Response('{}', { status: 404 })
  }) as typeof fetch
  return asked
}

test('an archive whose answer was lost is found in its receipt, and one that did not happen is refused', async t => {
  const asked = answering(t, 502, [receipt('STOPPING_BILLING'), null])
  assert.equal((await requestTeamArchive(pending, 'bearer')).status, 'STOPPING_BILLING')
  assert.deepEqual(asked, ['/api/v1/identity/teams/team-1/archive', '/api/team-archive/receipt'])
  await assert.rejects(requestTeamArchive(pending, 'bearer'), /ARCHIVE_UNCONFIRMED/)
})

test('an archive that goes on without its screen is followed until billing has stopped, and not for ever', async t => {
  let waits = 0
  const wait = async () => { waits += 1 }
  answering(t, 202, [receipt('STOPPING_BILLING'), null, receipt('ARCHIVED')])
  assert.equal(await teamArchiveSettled('ticket', wait), true)
  assert.equal(waits, 3)
  assert.equal(await teamArchiveSettled('ticket', wait), false)
  assert.equal(waits, 203)
})
