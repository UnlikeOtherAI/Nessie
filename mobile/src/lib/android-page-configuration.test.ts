import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
type Property = { type: string; key?: string; value: string }
const { handleDisplayChanges, removeHomeWidgets, setMemory } = require('../../plugins/with-android-pages') as {
  handleDisplayChanges: (manifest: object) => object
  removeHomeWidgets: (manifest: object) => object
  setMemory: (properties: Property[]) => Property[]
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

test('The Kotlin compiler gets a memory limit of its own, once', () => {
  const expo: Property[] = [
    { type: 'comment', value: 'Kept' },
    { type: 'property', key: 'org.gradle.jvmargs', value: '-Xmx2048m -XX:MaxMetaspaceSize=512m' },
  ]
  const twice = setMemory(setMemory(expo))
  assert.deepEqual(twice.map(({ key, value }) => key ?? value), ['Kept', 'org.gradle.jvmargs', 'kotlin.daemon.jvmargs'])
  assert.match(twice.at(-1)?.value ?? '', /^-Xmx4096m/)
})

test('Nessie Family takes the Home Screen widgets out of the library, and nothing else', () => {
  const push = { $: { 'android:name': 'com.example.Push' } }
  const application: Record<string, unknown> = { $: { 'android:name': '.MainApplication' }, service: [push] }
  const manifest = { manifest: { $: {}, application: [application] } }
  const gone = (name: string) => ({ $: { 'android:name': `works.nessie.chat.${name}`, 'tools:node': 'remove' } })

  removeHomeWidgets(removeHomeWidgets(manifest))
  assert.deepEqual(application.receiver, [gone('HomeWidgetProvider')])
  assert.deepEqual(application.service, [push, gone('HomeWidgetJobs')])
  assert.deepEqual(application.activity, [gone('HomeWidgetChooser')])
})
