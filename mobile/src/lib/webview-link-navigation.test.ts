import assert from 'node:assert/strict'
import test from 'node:test'

import { createWebViewLinkNavigation } from './webview-link-navigation'

const harness = () => {
  const calls = { system: [] as string[], browser: [] as string[], shell: [] as string[] }
  const navigation = createWebViewLinkNavigation({
    adminUrl: 'https://app.nessie.example',
    jitsiDomain: 'calls.nessie.example',
    openSystemUrl: async (url) => { calls.system.push(url) },
    openInAppBrowser: async (url) => { calls.browser.push(url) },
    loadInShell: (url) => { calls.shell.push(url) },
  })
  return { calls, navigation }
}

test('a chat link to another site opens in the in-app browser, not the shell', () => {
  const { calls, navigation } = harness()
  assert.equal(navigation.onShouldStartLoadWithRequest({
    isTopFrame: true, url: 'https://example.org/article',
  }), false)
  assert.deepEqual(calls, { system: [], browser: ['https://example.org/article'], shell: [] })
})

test('a target=_blank link takes the same route as a top-level tap', () => {
  const { calls, navigation } = harness()
  navigation.onOpenWindow('https://example.org/article')
  navigation.onOpenWindow('https://meet.google.com/abc-defg-hij')
  navigation.onOpenWindow('https://app.nessie.example/channels/c1')
  navigation.onOpenWindow('javascript:alert(1)')
  assert.deepEqual(calls, {
    system: ['https://meet.google.com/abc-defg-hij'],
    browser: ['https://example.org/article'],
    shell: ['https://app.nessie.example/channels/c1'],
  })
})

test('admin navigation stays in the shell and a launcher failure is contained', () => {
  const navigation = createWebViewLinkNavigation({
    adminUrl: 'https://app.nessie.example',
    jitsiDomain: 'calls.nessie.example',
    openSystemUrl: async () => undefined,
    openInAppBrowser: () => { throw new Error('no browser activity') },
    loadInShell: () => undefined,
  })
  assert.equal(navigation.onShouldStartLoadWithRequest({
    isTopFrame: true, url: 'https://app.nessie.example/channels/c1',
  }), true)
  assert.doesNotThrow(() => navigation.onShouldStartLoadWithRequest({
    isTopFrame: true, url: 'https://example.org',
  }))
})
