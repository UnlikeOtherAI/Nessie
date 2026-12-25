import assert from 'node:assert/strict'
import test from 'node:test'

import {
  callProviderOrigins,
  isAllowedCallExternalUrl,
  openAllowedCallExternalUrl,
  openShellExternalUrl,
} from './call-external-url'

const config = { jitsiDomain: 'calls.nessie.example' }

test('allows only exact HTTPS call-provider origins', () => {
  assert.equal(isAllowedCallExternalUrl('https://meet.google.com/abc-defg-hij', config), true)
  assert.equal(isAllowedCallExternalUrl('https://meet.google.com:443/abc-defg-hij', config), true)
  assert.equal(isAllowedCallExternalUrl('https://teams.microsoft.com/l/meetup-join/example', config), true)
  assert.equal(isAllowedCallExternalUrl('https://calls.nessie.example/room', config), true)
  assert.equal(isAllowedCallExternalUrl('https://meet.google.com.evil.test/room', config), false)
  assert.equal(isAllowedCallExternalUrl('http://meet.google.com/room', config), false)
  assert.equal(isAllowedCallExternalUrl('https://meet.google.com:444/room', config), false)
})

test('takes the Jitsi origin only from shell configuration', () => {
  assert.deepEqual(
    [...callProviderOrigins({ jitsiDomain: 'calls.nessie.example:8443' })].sort(),
    ['https://calls.nessie.example:8443', 'https://meet.google.com', 'https://teams.microsoft.com'],
  )
  assert.equal(isAllowedCallExternalUrl('https://calls.nessie.example/room', {
    jitsiDomain: 'calls.nessie.example:8443',
  }), false)
})

test('contains a synchronous allowlisted call URL launcher failure', () => {
  let result: boolean | undefined

  assert.doesNotThrow(() => {
    result = openAllowedCallExternalUrl('https://meet.google.com/abc-defg-hij', config, () => {
      throw new Error('native launcher lost its receiver')
    })
  })

  assert.equal(result, true)
})

test('Admin can open a blank support email only at the published address', () => {
  const opened: string[] = []
  const send = async (url: string) => { opened.push(url) }
  const address = 'mailto:support@nessie.works'
  assert.equal(openShellExternalUrl(address, config, send), true)
  assert.equal(openShellExternalUrl(address + '?body=example', config, send), false)
  assert.equal(openShellExternalUrl('mailto:other@example.test', config, send), false)
  assert.equal(openShellExternalUrl('https://meet.google.com/abc-defg-hij', config, send), true)
  assert.deepEqual(opened, [address, 'https://meet.google.com/abc-defg-hij'])
})
