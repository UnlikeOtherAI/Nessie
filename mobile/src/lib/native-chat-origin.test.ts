import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeChatApiOrigin, nativeChatGrant, nativeTeamGoogleReviewURL } from './native-chat-origin'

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
  assert.deepEqual(nativeChatGrant({ ...fields, epoch: 1, apiOrigin: 'https://api.test' }), fields)
  assert.equal(nativeChatGrant({ ...fields, generation: 1 }), undefined)
  const clients = { ...fields, surface: 'clients', path: '/comms/customers?list=a&view=people' }
  assert.deepEqual(nativeChatGrant({ ...clients, adminOrigin: 'https://untrusted.example' }), clients)
})

test('Google team review returns bind to the admitted document origin and team path', () => {
  const origin = 'https://org.example'
  const route = '/comms/accounts/connect'
  const source = origin + '/design' + route
  const destination = origin + '/design/settings/google?reviewChannel=team'
  const validate = (url: string, base = '/design', doc = source, installed = origin) =>
    nativeTeamGoogleReviewURL(url, base, doc, installed, route)
  assert.equal(validate(destination), destination)
  assert.equal(validate(origin + '/settings/google?reviewChannel=team', '', origin + route),
    origin + '/settings/google?reviewChannel=team')
  assert.equal(validate(destination.replace('org.example', 'api.example')), undefined)
  assert.equal(validate(destination, '/design', source, 'https://other.example'), undefined)
  assert.equal(validate(destination.replace('/design/', '/sales/'), '/sales'), undefined)
  assert.equal(validate(origin + '/settings/google?reviewChannel=team', ''), undefined)
  assert.equal(validate(origin + '/settings/google?reviewChannel=team', '', origin + '/design/channels'), undefined)
  assert.equal(validate(destination.replace('/design/', '/design%2Fsales/'), '/design%2Fsales'), undefined)
  assert.equal(validate(destination + '&next=https://other.example'), undefined)
})
