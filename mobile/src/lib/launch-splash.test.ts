import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const mobileRoot = fileURLToPath(new URL('../..', import.meta.url).toString())

type AppJson = {
  expo: {
    plugins: Array<string | [string, Record<string, unknown>]>
  }
}

test('Nessie uses a single centred app-icon splash screen without secondary launch artwork', () => {
  const appJson = JSON.parse(readFileSync(`${mobileRoot}/app.json`, 'utf8')) as AppJson
  const splashPlugin = appJson.expo.plugins.find(
    plugin => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen',
  ) as [string, Record<string, unknown>] | undefined
  assert.ok(splashPlugin, 'expo-splash-screen plugin must be configured')
  assert.deepEqual(splashPlugin[1], {
    image: './assets/splash-icon-rounded.png',
    imageWidth: 64,
    resizeMode: 'contain',
    backgroundColor: '#07152C',
  })
  assert.equal(existsSync(`${mobileRoot}/assets/splash-icon-rounded.png`), true)
  assert.equal(existsSync(`${mobileRoot}/assets/launch-ribbons.jpg`), false, 'ribbon graphic splash must be removed')
  assert.equal(existsSync(`${mobileRoot}/src/components/NativeLaunchArtwork.tsx`), false)

  const splashSource = readFileSync(`${mobileRoot}/src/components/NativeLaunchSplash.tsx`, 'utf8')
  assert.match(splashSource, /fade:\s*true/, 'system splash screen must fade out')
  assert.doesNotMatch(splashSource, /<Image\b/, 'no secondary in-app image splash should render')
  assert.match(splashSource, /onHidden/, 'launch splash must notify the shell once its fade finishes')

  const appSource = readFileSync(`${mobileRoot}/App.tsx`, 'utf8')
  assert.match(appSource, /webViewMounted/, 'WebView must lazy-mount after the cached native menu paints')
  assert.match(appSource, /onSplashHidden=\{directStart \? start\.begin : wakeWebView\}/,
    'after the fade a returning Android launch must try native restoration before loading a document')
  assert.match(appSource, /webViewMounted && !start\.rotating/,
    'the document must not race a native session refresh')
})
