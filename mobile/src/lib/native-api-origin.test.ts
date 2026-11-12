import assert from 'node:assert/strict'
import test from 'node:test'
import { bindNativeVoiceApi, nativeApiOrigin } from './native-api-origin'

test('voice credentials keep the build-selected origin, including self-hosted APIs', () => {
  for (const origin of ['https://api.nessie.works', 'https://api.self-hosted.test:8443', 'http://192.168.1.90:5454']) {
    assert.deepEqual(bindNativeVoiceApi({ apiBaseUrl: `${origin}/`, token: 'synthetic' }, origin), {
      apiBaseUrl: origin, token: 'synthetic',
    })
    assert.throws(() => bindNativeVoiceApi({ apiBaseUrl: 'https://foreign.test' }, origin))
  }
})

test('voice origin validation rejects credentials, paths, opaque schemes and ambiguous URLs', () => {
  for (const value of [
    'https://api.nessie.works.evil.test', 'https://api.nessie.works:444', 'http://api.nessie.works',
    'https://user:pass@api.nessie.works', 'https://api.nessie.works/api',
    'https://api.nessie.works/?query=1', 'https://api.nessie.works/#fragment',
    'blob:https://api.nessie.works/id', 'file:///api', '//api.nessie.works', '',
    ' https://api.nessie.works', 'https://api.nessie.works\\@evil.test',
  ]) assert.throws(() => bindNativeVoiceApi({ apiBaseUrl: value }, 'https://api.nessie.works'), value)
  assert.equal(nativeApiOrigin('https://api.nessie.works:443/'), 'https://api.nessie.works')
  assert.throws(() => bindNativeVoiceApi({ apiBaseUrl: 'https://api.nessie.works' }, 'invalid build origin'))
})
