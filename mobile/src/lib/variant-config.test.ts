import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { INTERFACE_NATIVE_APP_SCHEMES } from '@nessie/schemas/team-interface'

import { DEFAULT_NATIVE_SHELL_PRESENTATION, nativeShellPresentationFor } from '../components/native-shell-presentation'
import enGB from '../i18n/locales/en-GB/native.json'
import { nativeAppCopy } from './native-app-copy'
import {
  adminDocumentUrl, adminOwnsOrigin, DEV_ADMIN_ORIGIN, NESSIE_IDENTITY, nativeAuthCallbackUrl, parseVariantIdentity,
  resolveAdminUrl,
} from './variant-identity'

type Plugin = string | [string, Record<string, unknown>]
type ExpoConfig = Record<string, unknown> & {
  name: string
  slug: string
  scheme: string
  icon: string
  ios: Record<string, unknown> & { bundleIdentifier: string, infoPlist: Record<string, unknown> }
  android: Record<string, unknown> & {
    package: string
    adaptiveIcon: { foregroundImage: string, backgroundColor: string }
  }
  plugins: Plugin[]
  locales: Record<string, string>
  extra: Record<string, unknown>
}

const require = createRequire(import.meta.url)
const mobileRoot = fileURLToPath(new URL('../..', import.meta.url).toString())
const appJson = JSON.parse(readFileSync(`${mobileRoot}/app.json`, 'utf8')) as { expo: ExpoConfig }
const appConfig = require('../../app.config.js') as (input: { config: ExpoConfig }) => ExpoConfig
const { VARIANTS } = require('../../variants') as { VARIANTS: Record<string, unknown> }

const resolve = (variant: string | undefined): ExpoConfig => {
  const previous = process.env.NESSIE_APP_VARIANT
  if (variant === undefined) delete process.env.NESSIE_APP_VARIANT
  else process.env.NESSIE_APP_VARIANT = variant
  try {
    return appConfig({ config: structuredClone(appJson.expo) })
  } finally {
    if (previous === undefined) delete process.env.NESSIE_APP_VARIANT
    else process.env.NESSIE_APP_VARIANT = previous
  }
}

const pluginOptions = (config: ExpoConfig, name: string) =>
  (config.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === name) as [string, Record<string, unknown>])[1]

test('without a variant the Nessie app keeps its own identity', () => {
  const nessie = resolve(undefined)
  assert.deepEqual(resolve('nessie'), nessie)
  assert.equal(nessie.name, 'Nessie')
  assert.equal(nessie.slug, 'nessie')
  assert.equal(nessie.scheme, 'nessie')
  assert.equal(nessie.icon, './assets/icon.png')
  assert.equal(nessie.ios.bundleIdentifier, 'com.unlikeotherai.nessie')
  assert.equal(nessie.android.package, 'com.unlikeotherai.nessie')
  assert.deepEqual(nessie.ios.associatedDomains, ['applinks:app.nessie.works', 'applinks:*.nessie.works'])
  assert.deepEqual(nessie.locales, appJson.expo.locales)
  assert.deepEqual(nessie.extra, appJson.expo.extra)
  assert.equal(nessie.extra.nessieVariant, undefined)
  assert.deepEqual(pluginOptions(nessie, 'expo-splash-screen'), pluginOptions(appJson.expo, 'expo-splash-screen'))
  assert.equal(nessie.ios.infoPlist.NSCameraUsageDescription, appJson.expo.ios.infoPlist.NSCameraUsageDescription)
})

test('all work app locales supply camera permission copy and English matches the receipt capture prompt', () => {
  const nessie = resolve(undefined)
  const fallback = nessie.ios.infoPlist.NSCameraUsageDescription
  for (const [locale, file] of Object.entries(nessie.locales)) {
    const copy = (JSON.parse(readFileSync(`${mobileRoot}/${file}`, 'utf8')) as { ios: Record<string, string> }).ios
    const camera = copy.NSCameraUsageDescription
    assert.ok(camera?.trim(), locale)
    if (locale === 'en-GB' || locale === 'en-US') assert.equal(camera, fallback, locale)
    else assert.notEqual(camera, fallback, locale)
  }
})

test('Nessie Family carries its own identity on the same plugins', () => {
  const nessie = resolve(undefined)
  const family = resolve('family')
  assert.equal(family.name, 'Nessie Family')
  assert.equal(family.slug, 'nessie-family')
  assert.equal(family.scheme, 'nessie-family')
  assert.equal(family.ios.bundleIdentifier, 'works.nessie.family')
  assert.equal(family.ios.buildNumber, '27')
  assert.equal(nessie.ios.buildNumber, appJson.expo.ios.buildNumber, 'the family build number never moves Nessie\'s')
  assert.equal(family.android.package, 'works.nessie.family')
  assert.deepEqual(family.ios.associatedDomains, ['applinks:family.nessie.works'])
  assert.deepEqual(family.plugins.map(plugin => (Array.isArray(plugin) ? plugin[0] : plugin)),
    nessie.plugins.map(plugin => (Array.isArray(plugin) ? plugin[0] : plugin)))
  assert.deepEqual(pluginOptions(family, 'expo-splash-screen'), {
    image: './assets/family/splash-mark.png', imageWidth: 180, resizeMode: 'contain', backgroundColor: '#fff7ec',
  })
  assert.equal(family.android.adaptiveIcon.backgroundColor, '#fff7ec')
  assert.deepEqual(family.extra.eas, { projectId: 'e7c17896-1da4-4af8-8f39-49ae765c63fd' },
    'the family app builds in its own EAS project, never Nessie\'s')
  assert.notDeepEqual(family.extra.eas, nessie.extra.eas)
  assert.deepEqual(parseVariantIdentity(family.extra.nessieVariant), {
    id: 'family',
    adminUrl: 'https://family.nessie.works/app',
    scheme: 'nessie-family',
    devAdminPath: '/app',
    chrome: { paper: '#fff7ec', ink: '#0b172a', muted: '#566074', accent: '#0266fa', accentStrong: '#0149b8' },
  })
  for (const file of [family.icon, family.android.adaptiveIcon.foregroundImage,
    pluginOptions(family, 'expo-splash-screen').image, pluginOptions(family, './plugins/with-light-app-icon').image]) {
    assert.ok(existsSync(`${mobileRoot}/${String(file)}`), String(file))
  }
})

test('Nessie Family permission copy is English and Czech and names the family app', () => {
  const family = resolve('family')
  assert.deepEqual(Object.keys(family.locales).sort(), ['cs', 'en-GB', 'en-US'])
  for (const [locale, file] of Object.entries(family.locales)) {
    const copy = (JSON.parse(readFileSync(`${mobileRoot}/${file}`, 'utf8')) as { ios: Record<string, string> }).ios
    assert.deepEqual(Object.keys(copy).sort(), Object.keys(
      (JSON.parse(readFileSync(`${mobileRoot}/locales/${locale}.json`, 'utf8')) as { ios: Record<string, string> }).ios,
    ).sort(), locale)
    for (const value of Object.values(copy)) assert.match(value, /^Nessie Family /, locale)
    if (locale === 'en-GB') {
      for (const [key, value] of Object.entries(copy)) assert.equal(family.ios.infoPlist[key], value)
    }
  }
})

test('an unknown variant fails the build instead of producing Nessie', () => {
  assert.throws(() => resolve('famliy'), /Unknown NESSIE_APP_VARIANT/)
  assert.deepEqual(Object.keys(VARIANTS), ['family'])
})

test('the entry address follows override, then dev server, then the variant', () => {
  const family = parseVariantIdentity(resolve('family').extra.nessieVariant)
  assert.equal(resolveAdminUrl(NESSIE_IDENTITY, { dev: false }), 'https://app.nessie.works')
  assert.equal(resolveAdminUrl(NESSIE_IDENTITY, { dev: true }), DEV_ADMIN_ORIGIN)
  assert.equal(resolveAdminUrl(family, { dev: false }), 'https://family.nessie.works/app')
  assert.equal(resolveAdminUrl(family, { dev: true }), `${DEV_ADMIN_ORIGIN}/app`)
  assert.equal(resolveAdminUrl(family, { dev: true, override: 'https://x.test' }), 'https://x.test')
  assert.equal(parseVariantIdentity(undefined), NESSIE_IDENTITY)
  assert.throws(() => parseVariantIdentity({ id: 'family' }), /entry address/)
  assert.throws(() => parseVariantIdentity({ id: 'family', adminUrl: 'https://x.test' }), /URL scheme/)
  assert.throws(() => parseVariantIdentity({ id: 'family', adminUrl: 'https://x.test', scheme: 'Bad scheme' }), /URL scheme/)
})

test('each app signs in through its own scheme', () => {
  const nessie = resolve(undefined)
  const family = resolve('family')
  assert.equal(nativeAuthCallbackUrl(parseVariantIdentity(nessie.extra.nessieVariant)), 'nessie://auth/callback')
  assert.equal(nativeAuthCallbackUrl(parseVariantIdentity(family.extra.nessieVariant)), 'nessie-family://auth/callback')
  // The callback scheme is the one the generated app registers.
  assert.equal(parseVariantIdentity(family.extra.nessieVariant).scheme, family.scheme)
  assert.equal(NESSIE_IDENTITY.scheme, nessie.scheme)
  // The API registers the family callback from the same scheme.
  assert.equal(family.scheme, INTERFACE_NATIVE_APP_SCHEMES.family)
})

test('only an admin that owns its origin uses the cached release', () => {
  assert.equal(adminOwnsOrigin('https://app.nessie.works'), true)
  assert.equal(adminOwnsOrigin('https://app.nessie.works/'), true)
  assert.equal(adminOwnsOrigin(DEV_ADMIN_ORIGIN), true)
  assert.equal(adminOwnsOrigin('https://family.nessie.works/app'), false)
  assert.equal(adminOwnsOrigin(`${DEV_ADMIN_ORIGIN}/app`), false)
})

test('reload addresses stay inside the entry address\'s folder', () => {
  assert.equal(adminDocumentUrl('https://app.nessie.works', '/').href, 'https://app.nessie.works/')
  assert.equal(adminDocumentUrl('https://app.nessie.works', '/channels?x=1').href, 'https://app.nessie.works/channels?x=1')
  assert.equal(adminDocumentUrl('https://family.nessie.works/app', '/').href, 'https://family.nessie.works/app/')
  assert.equal(adminDocumentUrl('https://family.nessie.works/app', '/family/chat').href,
    'https://family.nessie.works/app/family/chat')
  assert.equal(adminDocumentUrl(`${DEV_ADMIN_ORIGIN}/app/`, '/login').href, `${DEV_ADMIN_ORIGIN}/app/login`)
})

test('pre-paint chrome is paper for the family app and unchanged for Nessie', () => {
  assert.equal(nativeShellPresentationFor(null), DEFAULT_NATIVE_SHELL_PRESENTATION)
  const family = nativeShellPresentationFor(parseVariantIdentity(resolve('family').extra.nessieVariant).chrome)
  assert.equal(family.background, '#fff7ec')
  assert.equal(family.chromeSurface, '#fff7ec')
  assert.equal(family.phoneText, '#0b172a')
  assert.equal(family.accent, '#0266fa')
  assert.equal(family.statusBarStyle, 'dark')
})

test('the generated display name fills the shared native app titles for both variants', () => {
  for (const [variant, name] of [[undefined, 'Nessie'], ['family', 'Nessie Family']] as const) {
    const config = resolve(variant)
    assert.equal(config.name, name)
    const copy = nativeAppCopy(enGB, config.name)
    assert.equal(copy.updates.title, `Update ${name}?`)
    assert.equal(copy.connection.title, `Can’t reach ${name}`)
  }
})
