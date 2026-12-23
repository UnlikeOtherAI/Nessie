import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeChatApiOrigin, nativeChatGrant, nativeTeamGoogleReviewURL } from './native-chat-origin'

test('uses the installed API audience for hosted, same-origin and self-hosted chat', () => {
  assert.equal(nativeChatApiOrigin('https://app.nessie.works/channels'), 'https://api.nessie.works')
  assert.equal(nativeChatApiOrigin('https://family.nessie.works/app'), 'https://api.nessie.works')
  assert.equal(nativeChatApiOrigin('http://127.0.0.1:5655'), 'http://127.0.0.1:5655')
  assert.equal(nativeChatApiOrigin('https://admin.example', 'https://api.example'), 'https://api.example')
  assert.equal(nativeChatApiOrigin('http://work.example'), undefined)
  for (const value of ['https://user@api.example', 'https://api.example/prefix', 'http://other.example', 'invalid']) {
    assert.equal(nativeChatApiOrigin('https://admin.example', value), undefined)
  }
})

test('the Expo grant contains only the admitted Swift string fields', () => {
  const fields = { owner: 'owner', path: '/threads', generation: 'generation', userId: 'viewer',
    token: 'fixture', teamId: 'team', organizationId: 'org', teams: '[]', messageLinkEntry: 'https://admin.test/login' }
  const admin = 'https://admin.test/clients', api = 'https://api.test'
  const source = 'https://admin.test/team/threads'
  const grant = { ...fields, routeBase: '/team', epoch: 1, apiOrigin: api, adminOrigin: 'https://external.test' }
  assert.deepEqual(nativeChatGrant(grant, admin, api, source), { ...fields, adminOrigin: 'https://admin.test' })
  assert.equal(nativeChatGrant({ ...grant, generation: 1 }, admin, api, source), undefined)
  assert.equal(nativeChatGrant({ ...grant, apiOrigin: 'https://external.test' }, admin, api, source), undefined)
  for (const slot of ['', '0123456789abcdef']) {
    assert.equal(nativeChatGrant({ ...grant, resumeSlot: slot }, admin, api, source)?.resumeSlot, slot)
  }
  for (const slot of [undefined, 'invalid', 12, '0'.repeat(17)]) {
    assert.equal(nativeChatGrant({ ...grant, resumeSlot: slot }, admin, api, source)?.resumeSlot, undefined)
  }
  assert.equal(nativeChatGrant({ ...grant, adminPage: 'agents' }, admin, api, source)?.adminPage, undefined)
  assert.equal(nativeChatGrant({ ...grant, path: '/admin/agents', adminPage: 'overview' }, admin, api, source)
    ?.adminPage, 'agents')
  assert.equal(nativeChatGrant({ ...grant, path: '/admin/agents?teamId=wrong' }, admin, api, source)
    ?.adminPage, undefined)
  for (const path of ['/admin/finance', '/admin/finance?section=labels']) {
    const finance = nativeChatGrant({ ...grant, path, adminPage: 'agents' }, admin, api, source)
    assert.ok(finance)
    assert.equal(finance.adminPage, undefined)
  }
  const clientId = 'aaaaaaaa-0000-4000-8000-000000000001'
  assert.equal(nativeChatGrant({ ...grant, nativeBrowserClientId: clientId }, admin, api, source)
    ?.nativeBrowserClientId, clientId)
  assert.equal(nativeChatGrant({ ...grant, nativeBrowserClientId: 'bad' }, admin, api, source)
    ?.nativeBrowserClientId, undefined)
  const review = 'https://admin.test/team/settings/google?reviewChannel=team'
  const reviewGrant = nativeChatGrant({ ...grant, teamGoogleReviewURL: review }, admin, api, source)
  assert.equal(reviewGrant?.teamGoogleReviewURL, review)
  assert.equal(nativeChatGrant({ ...grant, teamGoogleReviewURL: review.replace('admin.test', 'external.test') },
    admin, api, source)?.teamGoogleReviewURL, undefined)
})

test('the Clients Google return is bound to the installed document origin and team', () => {
  const site = 'https://admin.test'
  const source = site + '/work/comms/accounts/connect'
  const route = '/comms/accounts/connect?provider=gmail'
  const review = site + '/work/settings/google?reviewChannel=team'
  assert.equal(nativeTeamGoogleReviewURL(review, '/work', source, site, route), review)
  assert.equal(nativeTeamGoogleReviewURL(review, '/work', 'https://other.test/work/', site, route), undefined)
  assert.equal(nativeTeamGoogleReviewURL(review, '/work', site + '/other/', site, route), undefined)
  assert.equal(nativeTeamGoogleReviewURL(review.replace('/work/', '/other/'), '/work', source, site, route), undefined)
  assert.equal(nativeTeamGoogleReviewURL(review + '&redirect=elsewhere', '/work', source, site, route), undefined)
})
