import assert from 'node:assert/strict'
import test from 'node:test'

import { parseAccountId } from '../accounts.js'
import { buildNessieResourcePath } from '../resource-links.js'

const id = '8f3a5a00-0e64-4d10-a517-0d0b69c1d101'

test('an email account links to its one account page, addressed by store and id', () => {
  const provider = buildNessieResourcePath({ accountKind: 'provider', id, kind: 'connection', name: 'Work' })
  const mailbox = buildNessieResourcePath({ accountKind: 'mailbox', id, kind: 'connection', name: 'Support' })
  assert.equal(provider, `/settings/accounts/comms:${id}`)
  assert.equal(mailbox, `/settings/accounts/mailbox:${id}`)
  // Every link is an address the account page can read.
  for (const path of [provider, mailbox]) {
    assert.ok(parseAccountId(path.slice('/settings/accounts/'.length)))
  }
  // With no kind the id is a Google or Microsoft account's, as the route's
  // only form was before an account had a store in its address.
  assert.equal(
    buildNessieResourcePath({ id, kind: 'connection', name: 'Work' }),
    `/settings/accounts/comms:${id}`,
  )
})
