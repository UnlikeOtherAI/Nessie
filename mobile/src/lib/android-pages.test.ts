import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isAndroidPage, isComposePage } from '@nessie/screen-bar'
import { androidPageColumns } from './android-pages'

test('a wide window keeps the section menu beside its pages, and a Channels page draws its own list', () => {
  const single = { channelsWidth: 0, menuWidth: 0 }
  assert.deepEqual(androidPageColumns('/channels/room', 405, true), single)
  assert.deepEqual(androidPageColumns('/channels/?team=one', 1280, true), single)
  assert.deepEqual(androidPageColumns(undefined, 1280, true), single)
  assert.deepEqual(androidPageColumns('/channels/room', 1280, true), { channelsWidth: 427, menuWidth: 0 })
  assert.deepEqual(androidPageColumns('/comms/inbox', 1280, true), { channelsWidth: 0, menuWidth: 427 })
  assert.equal(androidPageColumns('/finance', 960, true).menuWidth, 320)
  assert.equal(androidPageColumns('/finance', 600, true).menuWidth, 0)
  assert.equal(androidPageColumns('/finance', 1280, false).menuWidth, 0)
  assert.equal(androidPageColumns('/threads', 800, false).channelsWidth, 280)
})

test('the person sets how wide the menu is, within its limits', () => {
  assert.equal(androidPageColumns('/comms/inbox', 1280, true, 35).menuWidth, 448)
  assert.equal(androidPageColumns('/comms/inbox', 800, true, 20).menuWidth, 280)
  assert.equal(androidPageColumns('/comms/inbox', 800, true, 50).menuWidth, 320)
})

test('Compose draws every Swift Clients pattern and Dev destination', () => {
  const file = new URL('../../modules/nessie-chat/ios/Clients/ClientsRoute.swift', import.meta.url)
  const source = readFileSync(fileURLToPath(file.href), 'utf8')
  const routes = [...source.matchAll(/\(\.\w+, "(\/[^"]+)"\)/g)].map(match => match[1]!.replace(/:\w+/g, 'one'))
  assert.ok(routes.length >= 45, 'read the Swift route list')
  for (const path of [...routes, '/dev', '/dev/machines?view=builds', '/dev/computers/one', '/dev/computers/one?view=sessions',
    '/dev/one/two?source=claude', '/dev/failing-ci', '/dev/model-preferences', '/dev/builderella', '/dev/builds/one',
    '/dev/builderella?fleet=flt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '/dev/deeptest', '/dev/deeptest/agreement',
    '/dev/work', '/dev/work/one', '/dev/work/one/sessions/two',
    '/dev/machines?view=capacity', '/dev/computers/one?view=availability', '/dev/t3/one/two',
    '/comms/newsletter?tab=forms&newForm=1&list=50000000-0000-4000-8000-000000000001',
    '/comms/newsletter?new=1&list=50000000-0000-4000-8000-000000000001',
    '/comms/newsletter/campaigns/50000000-0000-4000-8000-000000000001?tab=overview',
    '/comms/newsletter/campaigns/50000000-0000-4000-8000-000000000001?tab=recipients',
    '/comms/newsletter/forms?new=1']) assert.ok(isComposePage(path), path)
  assert.ok(isComposePage('/dev', true))
  for (const path of ['/dev/deeptest?kyc=return', '/dev/builderella?fleet=bad', '/dev/machines?view=load', '/dev/one/two?source=unknown', '/dev/work?view=done&view=open',
    '/comms//inbox', '/comms/accounts/%2e%2e', '/comms/customers/%00', '/comms/accounts/one/other']) {
    assert.equal(isComposePage(path), false, path)
  }
})

test('Compose draws channel, message, research and mail links, which the first version of its pages does not', () => {
  const id = '890df18a-a83f-46d6-8718-e03c7cb45702'
  const room = '/channels/' + id
  for (const path of ['/channels', '/channels/new', '/channels/inbox', '/channels/inbox/all', '/channels/inbox/compose',
    '/channels/inbox/all?subject=Budget%20review&from=alice&to=pat&since=2026-02-01',
    '/channels/inbox/mail/gmail/' + id + '?folder=all&subject=Budget%20review',
    '/channels/inbox/all?query=from%3Aalex', '/channels/inbox/mail/gmail/' + id + '?folder=all&query=proof',
    '/mail/compose', '/mail/gmail/' + id + '/provider-thread?folder=all',
    '/mail/gmail/' + id + '/compose?threadId=proof&agentCard=' + id,
    '/channels/inbox/mail/gmail/' + id + '/compose?threadId=proof&agentCard=' + id,
    '/channels/inbox/mail/mailbox/' + id + '/compose?folder=INBOX&agentCard=' + id,
    '/mail/mailbox/' + id + '/compose?folder=INBOX&agentCard=' + id,
    '/channels/inbox/mail/gmail/' + id + '/compose?compose=' + id,
    '/channels/inbox/mail/compose', '/channels/inbox/mail/gmail/' + id + '/threads/m?reply=1',
    '/unread-messages?channelId=' + id, '/threads?research=new', room, room + '/info/members/add',
    room + '/threads/' + id + '/replies/' + id + '?messageId=' + id, room + '?tab=files']) {
    assert.equal(isComposePage(path), true, path)
    assert.equal(isAndroidPage(path), false, path)
  }
  for (const path of [room + '?tab=unknown', room + '?message=42', room + '?agentCard=one', '/threads?research=42',
    '/channels/inbox/all?from=alex&other=1',
    '/channels/inbox/mail/mailbox/' + id + '/compose?agentCard=' + id + '&folder=a&folder=b',
    '/channels/inbox/mail/gmail/' + id + '/compose?agentCard=' + id + '&agentCard=' + id,
    '/mail/gmail/' + id + '/compose?agentCard=' + id + '&to=other',
    '/channels/inbox/mail/gmail/' + id + '/compose?agentCard=' + id + '&draftId=' + id,
    '/channels/inbox/all?query=a&other=b', '/mail/unknown/' + id + '/provider-thread',
    '/channels/inbox/mail/unknown/' + id, '/channels/inbox/mail/compose?bogus=1']) {
    assert.equal(isComposePage(path), false, path)
  }
})

test('a page takes only the precise routes and query states it draws', () => {
  for (const path of ['/alerts?unread=true', '/channels/inbox/unread?section=shared',
    '/channels/inbox/direct', '/channels/inbox/threads', '/channels/inbox/projects/one',
    '/comms/tasks/new?provider=deepcrm', '/comms/tasks/890df18a-a83f-46d6-8718-e03c7cb45702?action=cancel']) {
    assert.ok(isAndroidPage(path), path)
  }
  for (const path of ['/threads?research=new', '/alerts?cursor=123', '/alerts#here', '/channels/inbox/mail',
    '/channels/inbox/unread?channelId=123', '/unread-messages?channelId=123', '//alerts',
    '/comms/tasks/../settings', '/comms/tasks/%2f', '/comms/tasks/other', '/comms/tasks/new/extra']) {
    assert.equal(isAndroidPage(path), false, path)
  }
})
