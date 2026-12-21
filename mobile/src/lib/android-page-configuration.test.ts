import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { handleDisplayChanges } = require('../../plugins/with-android-pages') as {
  handleDisplayChanges: (manifest: object) => object
}

test('Android delivers font and display size changes to the existing page host only', () => {
  const original = 'keyboardHidden|orientation|screenSize|uiMode'
  const other = { 'android:name': '.OtherActivity', 'android:configChanges': original }
  const main = { 'android:name': '.MainActivity', 'android:configChanges': original }
  const manifest = { manifest: { application: [{
    $: { 'android:name': '.MainApplication' },
    activity: [{ $: other }, { $: main, 'intent-filter': [{
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
    }] }],
  }] } }

  handleDisplayChanges(handleDisplayChanges(manifest))
  assert.equal(main['android:configChanges'], original + '|fontScale|density')
  assert.equal(other['android:configChanges'], original)
})
