import assert from 'node:assert/strict'
import test from 'node:test'
import type { UploadedTheme } from '@nessie/schemas/custom-theme'
import { evaluateOrganizationTheme } from '@nessie/schemas/organization-theme'
import {
  DEFAULT_NATIVE_SHELL_PRESENTATION, reduceNativeShellPresentation,
} from '../components/native-shell-presentation'
import palettes from './theme/palettes.generated.json'
import { themeMessage, type Look } from './theme/palette'

const look = (over: Partial<Look> = {}): Look => ({
  applied: 'nessie', custom: null, organization: null, single: true, dark: false, focus: false, family: null, ...over,
})
const APPLIED: Look['applied'][] = [
  'nebula', 'midnight', 'daylight', 'blckwhte', 'forest', 'ocean', 'sunset', 'rose', 'graphite', 'sandstone', 'nessie',
  'contrast',
]

test('every theme gives every colour, on both platforms and at both sizes', () => {
  for (const applied of APPLIED) for (const single of [true, false]) for (const dark of [true, false]) {
    for (const focus of [true, false]) for (const family of [null, 'grown-up', 'young'] as const) {
      for (const platform of ['ios', 'android'] as const) {
        const message = themeMessage(look({ applied, single, dark, focus, family }), platform)
        const { chatColors = {}, type, ...colours } = message
        assert.equal(type, 'theme')
        for (const [name, value] of Object.entries({ ...colours, ...chatColors })) {
          assert.ok(value, `${applied} has no ${name}`)
          assert.doesNotMatch(String(value), /var\(|undefined/, `${applied} ${name}`)
        }
        const drawn = reduceNativeShellPresentation(DEFAULT_NATIVE_SHELL_PRESENTATION, message)
        assert.equal(drawn.background, message.background, `${applied} has a backdrop no shell can read`)
      }
    }
  }
})

test('Classic follows the device on a phone and stays as it is beside a list', () => {
  const phone = (dark: boolean) => themeMessage(look({ applied: 'nebula', dark }), 'ios')
  assert.equal(phone(false).headerSurface, palettes.nebulaPhone.rail)
  assert.equal(phone(true).headerSurface, palettes.nebulaPhoneDark.rail)
  assert.equal(phone(true).scheme, 'dark')
  const wide = (dark: boolean) => themeMessage(look({ applied: 'nebula', dark, single: false }), 'ios')
  assert.deepEqual(wide(true), wide(false))
  assert.equal(wide(false).headerSurface, palettes.navigation.nebula.rail)
})

test('Nessie draws its navigation in one palette and the work in another', () => {
  const message = themeMessage(look(), 'android')
  assert.equal(message.headerSurface, palettes.navigation.nessie.rail)
  assert.equal(message.listSurface, palettes.navigation.nessie.sb)
  assert.equal(message.chatColors?.surface, palettes.themes.nessie.main)
})

test('focus mode makes the list part of the work on a phone and part of the chrome beside it', () => {
  const phone = themeMessage(look({ focus: true }), 'ios')
  const pad = themeMessage(look({ focus: true, single: false }), 'ios')
  assert.equal(phone.headerSurface, palettes.focusChrome.rail)
  assert.equal(phone.listSurface, palettes.focusContent.sb)
  assert.equal(phone.background, palettes.focusContent.main)
  assert.equal(pad.listSurface, palettes.focusChrome.sb)
  assert.equal(pad.background, palettes.focusChrome.rail)
})

test('an organisation is drawn in the palette its four colours make', () => {
  const organization = evaluateOrganizationTheme({
    appearance: 'light', accent: '#1a73e8', surface: '#ffffff', sidebar: '#12233f',
  })
  const message = themeMessage(look({ applied: 'organization', organization }), 'ios')
  assert.equal(message.accent, organization.tokens.accent)
  assert.equal(message.headerSurface, organization.tokens.rail)
  assert.equal(message.scheme, 'light')
})

test('an uploaded theme brings its own navigation, and its see-through colours stay so', () => {
  const colours = (accent: string, rail: string) => ({
    ...palettes.themes.midnight, accent, rail, scrim: { hex: '#102030', alpha: 0.5 },
  })
  const custom = {
    id: '00000000-0000-4000-8000-000000000001', scope: 'team',
    manifest: {
      version: 1, name: 'Ours', appearance: 'light', colors: colours('#112233', '#445566'),
      navigation: { appearance: 'dark', colors: colours('#778899', '#000001') },
    },
  } as unknown as UploadedTheme
  const message = themeMessage(look({ applied: `custom:${custom.id}`, custom }), 'ios')
  assert.equal(message.accent, '#778899')
  assert.equal(message.headerSurface, '#000001')
  assert.equal(message.scheme, 'dark')
  assert.equal(message.chatColors?.contentAccent, '#112233')
  assert.equal(message.chatColors?.scrim, 'rgba(16,32,48,0.5)')
})

test('a child sees the light family colours at night, a parent the dark ones', () => {
  const night = (family: Look['family']) => themeMessage(look({ dark: true, family }), 'android').scheme
  assert.equal(night('young'), 'light')
  assert.equal(night('grown-up'), 'dark')
})
