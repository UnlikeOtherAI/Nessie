import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)
type Property = { type: string; key?: string; value: string }
const plugin = require('../../plugins/with-android-memory-optimization') as {
  trimManifestProviders: (manifest: Record<string, unknown>) => Record<string, unknown>
  patchAppBuildGradle: (contents: string) => string
  patchProjectBuildGradle: (contents: string) => string
  patchMainApplication: (contents: string) => string
  enableR8FullMode: (properties: Property[]) => Property[]
  appendProguardRules: (contents: string) => string
}

test('Android manifest optimization removes disabled Sentry/WorkManager startups and moves Kelpie provider', () => {
  const manifest = {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      application: [{ $: { 'android:name': '.MainApplication' } }],
    },
  }
  plugin.trimManifestProviders(plugin.trimManifestProviders(manifest))
  assert.equal((manifest.manifest.$ as Record<string, string>)['xmlns:tools'], 'http://schemas.android.com/tools')
  const app = manifest.manifest.application[0] as {
    provider?: Array<{ $: Record<string, string>; 'meta-data'?: Array<{ $: Record<string, string> }> }>
  }
  const providers = app.provider ?? []
  assert.equal(
    providers.filter(item => item.$['android:name'] === 'io.sentry.android.core.SentryInitProvider').length,
    1,
  )
  const ndk = providers.find(
    item => item.$['android:name'] === 'io.sentry.android.ndk.SentryNdkPreloadProvider',
  )
  assert.equal(ndk?.$['tools:node'], 'remove')
  const kelpie = providers.find(
    item => item.$['android:name'] === 'com.kelpie.browser.browser.DownloadFileProvider',
  )
  assert.equal(kelpie?.$['android:process'], ':kelpie')
  const startup = providers.find(item => item.$['android:name'] === 'androidx.startup.InitializationProvider')
  assert.equal(startup?.['meta-data']?.length, 1)
  assert.equal(startup?.['meta-data']?.[0]?.$['android:name'], 'androidx.work.WorkManagerInitializer')
  assert.equal(startup?.['meta-data']?.[0]?.$['tools:node'], 'remove')
})

test('Android build gradle, R8 properties, ProGuard rules, and MainApplication patches are idempotent', () => {
  const baseGradle = 'android { buildTypes { release { proguardFiles getDefaultProguardFile("proguard-android.txt") } } }'
  const gradle = plugin.patchAppBuildGradle(plugin.patchAppBuildGradle(baseGradle))
  assert.match(gradle, /proguard-android-optimize\.txt/)
  assert.match(gradle, /libsherpaonnx\.so/)
  assert.match(gradle, /libavcodec\.so/)
  assert.match(gradle, /pickFirsts \+= \['\*\*\/libonnxruntime\.so'\]/)
  assert.match(gradle, /macos-start-page\.png/)

  const rootGradle = plugin.patchProjectBuildGradle(plugin.patchProjectBuildGradle('allprojects { repositories {} }'))
  assert.equal(rootGradle.match(/Sherpa Maven repository/g)?.length, 1)
  assert.match(rootGradle, /https:\/\/xdcobra\.github\.io\/maven/)
  assert.match(rootGradle, /includeSourceInformation\.set\(false\)/)

  const props = plugin.enableR8FullMode(plugin.enableR8FullMode([
    { type: 'property', key: 'android.enableR8.fullMode', value: 'false' },
  ]))
  assert.deepEqual(props, [{ type: 'property', key: 'android.enableR8.fullMode', value: 'true' }])

  const rules = plugin.appendProguardRules(plugin.appendProguardRules('# base'))
  // Android keeps a page's reads by the class of the code that reads (PageReadCache.kt): R8 may not merge them.
  assert.match(rules, /-keep,allowshrinking class works\.nessie\.chat\.\*\* extends kotlin\.\S+\.SuspendLambda/)
  assert.equal(rules.match(/Nessie Android memory optimization/g)?.length, 1)
  assert.match(rules, /-repackageclasses 'o'/)
  assert.match(rules, /-keep class kotlin\.Metadata/)
  assert.match(rules, /-keep @interface expo\.modules\.kotlin\.records\.\*\*/)
  assert.match(rules, /works\.nessie\.session\.\*\*/)
  assert.match(rules, /com\.k2fsa\.sherpa\.onnx\.\*\*/)
  assert.match(rules, /org\.webrtc\.\*\*/)

  const mainApp = `class MainApplication : Application() {\n  override fun onCreate() {\n    super.onCreate()\n    SoLoader.init(this, false)\n  }\n}\n`
  const patched = plugin.patchMainApplication(plugin.patchMainApplication(mainApp))
  assert.equal(patched.match(/getProcessName\(\) != packageName/g)?.length, 1)
  assert.match(patched, /OkHttpClientProvider\.setOkHttpClientFactory/)
  assert.match(patched, /CookieJarContainer/)
  assert.match(patched, /\$\{item\.domain\}\|\$\{item\.path\}\|\$\{item\.name\}/)
})
