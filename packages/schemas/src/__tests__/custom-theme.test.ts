import test from 'node:test'
import assert from 'node:assert/strict'
import { CustomThemeManifestSchema, CustomThemeUploadSchema, customThemeCss, exampleCustomTheme } from '../custom-theme.js'

test('example contains every token and emits validated CSS with reduced motion', () => {
  const manifest = exampleCustomTheme()
  const css = customThemeCss({ id: '12345678-1234-1234-1234-123456789abc', scope: 'team', manifest })
  assert.match(css, /--font-size-base:0.9375rem/)
  assert.match(css, /prefers-reduced-motion:reduce/)
  assert.match(css, /--duration-base:0ms/)
})
test('unsupported properties, injected colours, inaccessible text and excessive dimensions fail', () => {
  const manifest = exampleCustomTheme()
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest, css: 'body{display:none}' }).success, false)
  assert.equal(CustomThemeManifestSchema.safeParse({
    ...manifest, colors: { ...manifest.colors, accent: 'url(https://evil)' },
  }).success, false)
  assert.equal(CustomThemeManifestSchema.safeParse({
    ...manifest, colors: { ...manifest.colors, tx: manifest.colors.main },
  }).success, false)
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest, radii: { sm: 1000 } }).success, false)
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest, typography: { body: 'url(font)' } }).success, false)
  const incomplete = { ...manifest.colors }; delete (incomplete as Partial<typeof incomplete>).tx
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest, colors: incomplete }).success, false)
})
test('uppercase hex normalizes and name has bounded meaningful length', () => {
  const manifest = exampleCustomTheme()
  const normalized = CustomThemeManifestSchema.parse({ ...manifest, colors: { ...manifest.colors, accent: '#2563EB' } })
  assert.equal(normalized.colors.accent, '#2563eb')
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest, name: ' '.repeat(20) }).success, false)
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest, name: 'x'.repeat(61) }).success, false)
})

test('logo references accept only fixed PNG names and require matching canonical content', () => {
  const manifest = exampleCustomTheme()
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest, logos: {} }).success, false)
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest,
    logos: { organization: 'https://example.test/logo.png' } }).success, false)
  assert.equal(CustomThemeUploadSchema.safeParse({ manifest: { ...manifest,
    logos: { organization: 'organization.png' } } }).success, false)
  assert.equal(CustomThemeUploadSchema.safeParse({ manifest,
    logos: { team: { data: 'YQ==', width: 2, height: 2 } } }).success, false)
})


test('navigation is an independent complete contrast-checked palette', () => {
  const manifest = exampleCustomTheme()
  const navigation = { appearance: 'dark' as const, colors: { ...manifest.colors } }
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest, navigation }).success, true)
  const invalid = CustomThemeManifestSchema.safeParse({ ...manifest,
    navigation: { ...navigation, colors: { ...navigation.colors, tx: navigation.colors.sb } } })
  assert.equal(invalid.success, false)
  if (!invalid.success) assert.ok(invalid.error.issues.some((issue) => issue.path.join('.') === 'navigation.colors.tx'))
  const incomplete = { ...navigation.colors }; delete (incomplete as Partial<typeof incomplete>).tx
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest,
    navigation: { ...navigation, colors: incomplete } }).success, false)
  assert.equal(CustomThemeManifestSchema.safeParse({ ...manifest,
    navigation: { ...navigation, css: 'body{display:none}' } }).success, false)
  const css = customThemeCss({ id: '12345678-1234-1234-1234-123456789abc', scope: 'team',
    manifest: { ...manifest, navigation } })
  assert.match(css, /--navigation-color-scheme:dark;/)
  assert.ok(css.includes(`--navigation-tx:${manifest.colors.tx};`))
  assert.ok(css.includes(`--main:${manifest.colors.main};`))
})
