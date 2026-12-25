import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isConnectorAuthorizationUrl,
  openConnectorAuthorizationUrl,
} from './connector-authorization'

test('connector authorization accepts only a credential-free HTTPS URL', () => {
  assert.equal(isConnectorAuthorizationUrl('https://idp.example/authorize?state=one'), true)
  assert.equal(isConnectorAuthorizationUrl('http://idp.example/authorize'), false)
  assert.equal(isConnectorAuthorizationUrl('javascript:alert(1)'), false)
  assert.equal(isConnectorAuthorizationUrl('https://person:secret@idp.example/authorize'), false)
  assert.equal(isConnectorAuthorizationUrl('not a URL'), false)
})

test('the native shell confirms a validated authorization URL after the OS accepts it', async () => {
  const opened: string[] = []
  assert.equal(
    await openConnectorAuthorizationUrl('https://idp.example/authorize?state=one', async (url) => {
      opened.push(url)
    }),
    'opened',
  )
  assert.deepEqual(opened, ['https://idp.example/authorize?state=one'])

  assert.equal(
    await openConnectorAuthorizationUrl('https://person:secret@idp.example/authorize', async (url) => {
      opened.push(url)
    }),
    'failed',
  )
  assert.deepEqual(opened, ['https://idp.example/authorize?state=one'])
})

test('reports synchronous and asynchronous operating-system opener failures', async () => {
  const syncResult = await openConnectorAuthorizationUrl(
    'https://idp.example/authorize?state=one',
    () => {
      throw new Error('native launcher lost its receiver')
    },
  )
  const asyncResult = await openConnectorAuthorizationUrl(
    'https://idp.example/authorize?state=one',
    async () => { throw new Error('OS rejected the URL') },
  )

  assert.equal(syncResult, 'failed')
  assert.equal(asyncResult, 'failed')
})
