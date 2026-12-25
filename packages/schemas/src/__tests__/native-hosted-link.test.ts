import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseNativeHostedLink } from '../native-hosted-link.js'

test('native links preserve the destination while separating team and family addresses', () => {
  const path = '/channels/c/threads/t?message=m#recent'
  assert.deepEqual(parseNativeHostedLink(`https://app.nessie.works${path}`, 'nessie'), { path })
  assert.deepEqual(parseNativeHostedLink(`https://eu.nessie.works/design${path}`, 'nessie'), {
    host: 'eu.nessie.works', team: 'design', path,
  })
  assert.deepEqual(parseNativeHostedLink('https://family.nessie.works/app/family/chat?topic=1', 'family'),
    { path: '/family/chat?topic=1' })
})

test('native links open the calendar, feedback and a browser in a window of its own', () => {
  for (const path of ['/calendar', '/feedback', '/browser-window/00000000-0000-4000-8000-000000000001']) {
    assert.deepEqual(parseNativeHostedLink(`https://app.nessie.works${path}`, 'nessie'), { path })
    assert.deepEqual(parseNativeHostedLink(`https://eu.nessie.works/design${path}`, 'nessie'),
      { host: 'eu.nessie.works', team: 'design', path })
  }
})

test('native links refuse lookalikes, public routes, other variants and credentials', () => {
  for (const url of [
    'https://app.nessie.works.example/channels',
    'https://app.nessie.works@other.test/channels',
    'https://name@app.nessie.works/channels',
    'https://app.nessie.works:9000/channels',
    'http://app.nessie.works/channels',
    'https://app.nessie.works/login?code=one',
    'https://api.nessie.works/design/channels',
    'https://family.nessie.works/app/channels',
    'https://eu.nessie.works/design/../channels',
    'https://eu.nessie.works/design%2fchannels',
    'https://nessie.works/docs/channels',
    'https://nested.eu.nessie.works/design/channels',
  ]) assert.equal(parseNativeHostedLink(url, 'nessie'), null, url)
  assert.equal(parseNativeHostedLink('https://family.nessie.works/application/family/chat', 'family'), null)
})
