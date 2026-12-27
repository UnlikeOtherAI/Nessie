import assert from 'node:assert/strict'
import test from 'node:test'
import { enginesIn, problemsOf } from './lint-no-web-engine.mjs'

const EXCLUDED = { expo: { autolinking: { exclude: ['@expo/dom-webview', '@expo/log-box'] } } }
const problems = (files, exempt = new Map()) => problemsOf(new Map(Object.entries(files)), exempt)

test('each way to name a web engine is found, with its line', () => {
  for (const [line, name] of [
    ['let page = WKWebView(frame: .zero)', 'WKWebView'],
    ['import WebKit', 'import WebKit'],
    ['#import <WebKit/WebKit.h>', '<WebKit/'],
    ['#import "WebKit/WebKit.h"', '"WebKit/WebKit.h"'],
    ['@import WebKit;', 'import WebKit'],
    ["s.frameworks = 'WebKit'", "'WebKit'"],
    ['let old = UIWebView()', 'UIWebView'],
    ['import android.webkit.WebView', 'android.webkit'],
    ['implementation "androidx.webkit:webkit:1.14.0"', 'androidx.webkit'],
    ["import { WebView } from 'react-native-webview'", 'react-native-webview'],
    ["import '@nessie/admin-host'", '@nessie/admin-host'],
    ["import '../../../admin/src/pages/admin/native-admin/host/contract'", 'pages/admin/native-admin'],
    ["const withAdmin = require('./metro-admin')", 'metro-admin'],
  ]) assert.deepEqual(enginesIn(`first\n${line}`), [{ line: 2, name }], line)
})

test('the system’s browser, its sign-in sheet and words about the web are no web engine', () => {
  assert.deepEqual(enginesIn([
    'import SafariServices', 'SFSafariViewController(url: url)', 'ASWebAuthenticationSession(url: url)',
    'import androidx.browser.customtabs.CustomTabsIntent', "import * as WebBrowser from 'expo-web-browser'",
    '// As the web app does it.', 'QLPreviewController()',
  ].join('\n')), [])
})

test('a screen, a design system part or a comment that names one fails, and the agent’s browser does not', () => {
  assert.deepEqual(problems({
    'mobile/modules/nessie-chat/ios/Page.swift': 'import SwiftUI\nimport WebKit',
    'packages/mobile-ui/android/Part.kt': '// android.webkit draws it',
    'mobile/modules/nessie-kelpie/ios/Browser.swift': 'import WebKit',
    'desktop/Page.swift': 'import WebKit',
  }), [
    'mobile/modules/nessie-chat/ios/Page.swift:2 names import WebKit.',
    'packages/mobile-ui/android/Part.kt:1 names android.webkit.',
  ])
})

test('a manifest or a patch that brings one back fails', () => {
  const manifest = { ...EXCLUDED, dependencies: { 'react-native-webview': '13.16.0' } }
  assert.deepEqual(problems({ 'mobile/package.json': JSON.stringify(manifest) }), [
    'mobile/package.json depends on react-native-webview.', 'mobile/package.json:1 names react-native-webview.',
  ])
  assert.deepEqual(problems({
    'packages/mobile-ui/package.json': JSON.stringify({ devDependencies: { '@expo/dom-webview': '55.0.6' } }),
  }), ['packages/mobile-ui/package.json depends on @expo/dom-webview.'])
  assert.deepEqual(problems({
    'pnpm-workspace.yaml':
      'patchedDependencies:\n  react-native-webview@13.16.0: mobile/patches/web.patch\n  a@1: a.patch',
  }), ['pnpm-workspace.yaml patches a web engine: react-native-webview@13.16.0: mobile/patches/web.patch'])
})

test('a library that brings a web view along fails, and so does a shared package that names one', () => {
  assert.deepEqual(problems({
    'pnpm-lock.yaml': "packages:\n\n  react-native-webview@13.16.0:\n    resolution: {integrity: x}\n",
  }), ['pnpm-lock.yaml installs react-native-webview. Find who brings it with pnpm why -r.'])
  assert.deepEqual(problems({ 'pnpm-lock.yaml': "  a@1:\n    react-native-webview: '*'\n" }), [])
  assert.deepEqual(problems({ 'packages/screen-bar/src/page.ts': "import 'react-native-webview'" }), [
    'packages/screen-bar/src/page.ts:1 names react-native-webview.',
  ])
})

test('the web views Expo brings along stay out of the app', () => {
  assert.deepEqual(problems({ 'mobile/package.json': JSON.stringify(EXCLUDED) }), [])
  assert.deepEqual(problems({ 'mobile/package.json': '{}' }), ['@expo/dom-webview', '@expo/log-box'].map(library =>
    `mobile/package.json lets Expo link ${library}. Name it in expo.autolinking.exclude.`))
})

test('a file on the list may name one, and leaves the list when it does not', () => {
  const file = 'packages/mobile-ui/ios/Preview.swift'
  const exempt = new Map([[file, 'for now']])
  assert.deepEqual(problems({ [file]: 'import WebKit' }, exempt), [])
  for (const files of [{ [file]: 'import SwiftUI' }, {}]) {
    assert.deepEqual(problems(files, exempt), [`${file} names no web engine. Take it off the list.`])
  }
})
