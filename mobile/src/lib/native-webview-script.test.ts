import assert from 'node:assert/strict'
import test from 'node:test'

import { bootDocumentUrl, forgetBootMarkerScript } from './boot-marker'
import { nativeExternalAuthDeliveryScript } from './external-auth-delivery'
import { nativeBackScript, nativeSelectTabScript } from './native-phone-navigation'
import {
  nativeAppForegroundScript,
  nativePhoneTabBarClearanceScript,
  nativePushPathScript,
  nativeShellInfoScript,
  wrapNativeWebViewScript,
} from './native-shell'
import { INJECTED } from './webview-inject'

const scriptBuilders: ReadonlyArray<{ name: string; script: () => string }> = [
  {
    name: 'nativeExternalAuthDeliveryScript',
    script: () => nativeExternalAuthDeliveryScript({ id: 1, url: 'nessie://auth/callback?code=code' }),
  },
  { name: 'nativeSelectTabScript', script: () => nativeSelectTabScript('/channels') },
  { name: 'nativeBackScript', script: () => nativeBackScript() },
  {
    name: 'nativeShellInfoScript',
    script: () => nativeShellInfoScript({
      appIcon: null,
      bottomInset: 0,
      clientId: 'client-id',
      formFactor: 'phone',
      pendingPushPath: null,
      platform: 'ios',
      voiceCall: true,
      connectorAuthorizationAcknowledgement: true,
      fileExport: true,
      authCallbackUrl: 'nessie://auth/callback',
      app: 'nessie',
    }),
  },
  { name: 'nativePhoneTabBarClearanceScript', script: () => nativePhoneTabBarClearanceScript(0) },
  { name: 'nativePushPathScript(path)', script: () => nativePushPathScript('/channels') },
  { name: 'nativePushPathScript(null)', script: () => nativePushPathScript(null) },
  { name: 'nativeAppForegroundScript', script: () => nativeAppForegroundScript(true) },
  { name: 'forgetBootMarkerScript', script: () => forgetBootMarkerScript },
  { name: 'INJECTED', script: () => INJECTED },
]

for (const { name, script } of scriptBuilders) {
  test(`${name} terminates and parses through the native WebView wrapper`, () => {
    const source = script()
    assert.match(source, /;\s*$/)
    const wrapped = wrapNativeWebViewScript(source)
    assert.match(wrapped, /\ntrue;$/)
    assert.doesNotThrow(() => new Function(wrapped))
  })
}

test('a document that was asked for again stands at its own address before the page reads it', () => {
  const addressAfter = (href: string): string => {
    let address = href
    class History { replaceState(_state: unknown, _title: string, next: string): void { address = next } }
    const history = Object.assign(new History(), {
      state: null, replaceState: () => assert.fail('the wrapper reports a finished load'),
    })
    new Function('window', forgetBootMarkerScript)({ History, history, location: { href } })
    return address
  }
  const channels = new URL('https://app.nessie.works/channels')
  assert.equal(bootDocumentUrl(channels, 2), 'https://app.nessie.works/channels?__boot=2')
  assert.equal(addressAfter(bootDocumentUrl(channels, 2)), '/channels')
  assert.equal(
    addressAfter(bootDocumentUrl(new URL('https://app.nessie.works/projects?view=board#top'), 3)),
    '/projects?view=board#top')
  assert.equal(addressAfter(channels.toString()), channels.toString())
})
