import assert from 'node:assert/strict'
import test from 'node:test'
import { MicrosoftGraphClient } from '../src/client.js'
import { runMicrosoftIncrementalSync } from '../src/sync.js'

test('Graph current folder IDs exclude localized Junk, Deleted and Sent mail and moved or missing messages', async () => {
  let parent = 'inbox-id'
  let status = 200
  const client = new MicrosoftGraphClient({ clientId: 'fixture', fetch: async (url) => {
    const inbox = url.includes('/mailFolders/inbox?')
    const junk = url.includes('/mailFolders/junkemail?')
    const deleted = url.includes('/mailFolders/deleteditems?')
    const sent = url.includes('/mailFolders/sentitems?')
    assert.ok(inbox || junk || deleted || sent || new URL(url).searchParams.get('$select') === 'id,parentFolderId')
    const current = inbox || junk || deleted || sent ? 200 : status
    return { ok: current === 200, status: current,
      json: async () => inbox ? { id: 'inbox-id' } : junk ? { id: 'localized-junk-id' } : deleted
        ? { id: 'localized-deleted-id' } : sent ? { id: 'localized-sent-id' } : { id: 'message', parentFolderId: parent },
      text: async () => '' }
  } })
  assert.deepEqual(await client.readMailAutomationPlacement('synthetic-token', 'message'),
    { folderIds: ['inbox-id'], inboxFolderId: 'inbox-id', automationExcluded: false, excludedFolderIds: [] })
  parent = 'localized-junk-id'
  assert.deepEqual(await client.readMailAutomationPlacement('synthetic-token', 'message'),
    { folderIds: ['localized-junk-id'], inboxFolderId: 'inbox-id', automationExcluded: true, excludedFolderIds: ['localized-junk-id'] })
  parent = 'localized-deleted-id'
  assert.deepEqual(await client.readMailAutomationPlacement('synthetic-token', 'message'),
    { folderIds: [parent], inboxFolderId: 'inbox-id', automationExcluded: true, excludedFolderIds: [parent] })
  parent = 'localized-sent-id'
  assert.deepEqual(await client.readMailAutomationPlacement('synthetic-token', 'message'),
    { folderIds: [parent], inboxFolderId: 'inbox-id', automationExcluded: true, excludedFolderIds: [parent] })
  status = 404
  assert.equal(await client.readMailAutomationPlacement('synthetic-token', 'message'), null)
})

test('legacy Graph delta folders never announce Junk as an unattended arrival', async () => {
  const fetch = async (url: string) => ({ ok: true, status: 200, json: async () =>
    url.includes('/mailFolders/junkemail?') ? { id: 'junk-id' }
      : url.includes('/mailFolders/deleteditems?') ? { id: 'deleted-id' }
        : url.includes('/mailFolders/sentitems?') ? { id: 'sent-id' }
        : url.includes('/mailFolders?') ? { value: [{ id: 'junk-id' }] } : {
      value: [{ id: 'spam', parentFolderId: 'junk-id', receivedDateTime: '2026-10-13T07:00:00Z' }],
      '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/mailFolders/junk-id/messages/delta?token=new',
    }, text: async () => '' })
  const result = await runMicrosoftIncrementalSync(new MicrosoftGraphClient({ fetch, clientId: 'fixture' }),
    { fetch, clientId: 'fixture' }, { id: 'connection', provider: 'microsoft', organizationId: 'org',
      ownerUserId: 'owner', externalUserId: 'owner@example.test', externalTenantId: 'tenant',
      credential: { accessToken: 'synthetic-token', scopes: ['Mail.Read'] } },
    { cursor: JSON.stringify({ kind: 'incremental', folderIndex: 0,
      folders: [{ id: 'junk-id', deltaLink: 'https://graph.microsoft.com/v1.0/me/messages/delta?token=old' }] }) })
  assert.equal(result.events.length, 1)
  assert.equal(result.events[0]!.automationExcluded, true)
  assert.deepEqual(result.events[0]!.mailFolderIds, ['junk-id'])
})
