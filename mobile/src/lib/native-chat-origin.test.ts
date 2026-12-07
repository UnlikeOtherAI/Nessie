import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeChatApiOrigin, nativeChatGrant } from './native-chat-origin'

test('uses the installed API audience for hosted, same-origin and self-hosted chat', () => {
  assert.equal(nativeChatApiOrigin('https://app.nessie.works/channels'), 'https://api.nessie.works')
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
  const grant = { ...fields, epoch: 1, apiOrigin: api, adminOrigin: 'https://external.test' }
  assert.deepEqual(nativeChatGrant(grant, admin, api), { ...fields, adminOrigin: 'https://admin.test' })
  assert.equal(nativeChatGrant({ ...grant, generation: 1 }, admin, api), undefined)
  assert.equal(nativeChatGrant({ ...grant, apiOrigin: 'https://external.test' }, admin, api), undefined)
  const review = 'https://admin.test/team/settings/google?reviewChannel=team'
  assert.equal(nativeChatGrant({ ...grant, teamGoogleReviewURL: review }, admin, api)?.teamGoogleReviewURL, review)
  assert.equal(nativeChatGrant({ ...grant, teamGoogleReviewURL: review.replace('admin.test', 'external.test') },
    admin, api)?.teamGoogleReviewURL, undefined)
})
