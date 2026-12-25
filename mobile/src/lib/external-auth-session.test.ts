import assert from 'node:assert/strict'
import test from 'node:test'

import {
  externalAuthErrorResult,
  isNativeAuthCallbackUrl,
  mapExternalAuthSessionResult,
} from './external-auth-result'

const CALLBACK = 'nessie://auth/callback'
const FAMILY_CALLBACK = 'nessie-family://auth/callback'

test('maps every Expo auth-session terminal result to an exact-state callback delivery', () => {
  assert.deepEqual(mapExternalAuthSessionResult(
    { type: 'success', url: 'nessie://auth/callback?code=x' },
    CALLBACK,
    'pkce-state',
  ), {
    callbackUrl: 'nessie://auth/callback?code=x&state=pkce-state',
    kind: 'callback',
  })
  assert.equal(
    mapExternalAuthSessionResult(
      { type: 'success', url: 'nessie://auth/callback?code=x&state=provider-state' },
      CALLBACK,
      'launch-state',
    ).callbackUrl,
    'nessie://auth/callback?code=x&state=provider-state',
  )
  for (const type of ['cancel', 'dismiss']) {
    assert.deepEqual(mapExternalAuthSessionResult({ type }, CALLBACK, 'pkce-state'), {
      callbackUrl: 'nessie://auth/callback?error=access_denied&state=pkce-state',
      kind: 'cancelled',
    })
  }
  assert.equal(mapExternalAuthSessionResult({ type: 'success', url: 'https://example.test/?code=x' }, CALLBACK).kind, 'error')
  assert.deepEqual(mapExternalAuthSessionResult({ type: 'locked' }, CALLBACK, 'pkce-state'), {
    callbackUrl: 'nessie://auth/callback?error=native_auth_error&state=pkce-state',
    kind: 'error',
  })
})

test('the family app addresses every terminal result to its own scheme', () => {
  assert.deepEqual(mapExternalAuthSessionResult({ type: 'cancel' }, FAMILY_CALLBACK, 's1'), {
    callbackUrl: 'nessie-family://auth/callback?error=access_denied&state=s1',
    kind: 'cancelled',
  })
  assert.deepEqual(externalAuthErrorResult(FAMILY_CALLBACK, 's1'), {
    callbackUrl: 'nessie-family://auth/callback?error=native_auth_error&state=s1',
    kind: 'error',
  })
  assert.equal(
    mapExternalAuthSessionResult({ type: 'success', url: `${FAMILY_CALLBACK}?code=c` }, FAMILY_CALLBACK, 's1').callbackUrl,
    'nessie-family://auth/callback?code=c&state=s1',
  )
})

test('connector consent needs its own callback and the state actually returned by Nessie', () => {
  const callback = 'nessie://consent/callback'
  const complete = (url: string) => mapExternalAuthSessionResult({ type: 'success', url }, callback, 'expected', true)
  const success = `${callback}?state=expected&connected=google`
  assert.deepEqual(complete(success), { kind: 'callback', callbackUrl: success })
  for (const url of [
    `${callback}?connected=google`,
    `${callback}?state=other&connected=google`,
    `${CALLBACK}?state=expected&code=secret`,
  ]) assert.equal(complete(url).kind, 'error')
})

test('only the running app\'s own sign-in return is taken from an opened address', () => {
  assert.equal(isNativeAuthCallbackUrl(`${FAMILY_CALLBACK}?code=c&state=s`, FAMILY_CALLBACK), true)
  assert.equal(isNativeAuthCallbackUrl(`${FAMILY_CALLBACK}?error=access_denied`, FAMILY_CALLBACK), true)
  assert.equal(isNativeAuthCallbackUrl(FAMILY_CALLBACK, FAMILY_CALLBACK), true)
  for (const other of [
    `${CALLBACK}?code=c`,
    'nessie-family://auth/callbackx?code=c',
    'nessie-family://auth/callback/more?code=c',
    'nessie-family://auth/callback#code=c',
    'nessie-family://dictation?keyboard=1',
    'nessie-family://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8083',
    'https://family.nessie.works/app/login?code=c',
  ]) assert.equal(isNativeAuthCallbackUrl(other, FAMILY_CALLBACK), false, other)
  assert.equal(isNativeAuthCallbackUrl(`${FAMILY_CALLBACK}?code=c`, CALLBACK), false)
})
