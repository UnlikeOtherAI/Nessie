import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const localeCodes = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es'] as const
const permissionKeys = [
  'NSCameraUsageDescription',
  'NSMicrophoneUsageDescription',
  'NSPhotoLibraryUsageDescription',
  'NSLocalNetworkUsageDescription',
] as const

const appConfig = JSON.parse(
  readFileSync(fileURLToPath(new URL('../app.json', import.meta.url).toString()), 'utf8'),
) as {
  expo: {
    ios: { infoPlist: { CFBundleAllowMixedLocalizations?: boolean } }
    locales?: Record<string, string>
  }
}

test('Expo maps every supported language to localized iOS permission descriptions', () => {
  assert.equal(appConfig.expo.ios.infoPlist.CFBundleAllowMixedLocalizations, true)
  assert.deepEqual(Object.keys(appConfig.expo.locales ?? {}).sort(), [...localeCodes].sort())

  for (const locale of localeCodes) {
    const path = appConfig.expo.locales?.[locale]
    assert.equal(path, `./locales/${locale}.json`)
    const catalog = JSON.parse(
      readFileSync(fileURLToPath(new URL(`../locales/${locale}.json`, import.meta.url).toString()), 'utf8'),
    ) as { ios?: Record<string, unknown> }
    assert.deepEqual(Object.keys(catalog.ios ?? {}).sort(), [...permissionKeys].sort(), locale)
    for (const key of permissionKeys) {
      assert.equal(typeof catalog.ios?.[key], 'string', `${locale}/${key}`)
      assert.ok(String(catalog.ios?.[key]).trim().length > 0, `${locale}/${key} is empty`)
    }
  }
})
