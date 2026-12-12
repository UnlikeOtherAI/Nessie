import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveThemeChoice } from '../src/providers/theme-resolution.ts'

const custom = 'custom:12345678-1234-1234-1234-123456789abc'
const base = { localChoice: null, organizationHasTheme: false, signedIn: true,
  serverChoice: undefined, systemDark: false, defaultChoice: 'forest' as const, availableCustomThemes: [custom] }
test('team default reaches unconfigured account and explicit preference wins', () => {
  assert.equal(resolveThemeChoice(base).applied, 'forest')
  assert.equal(resolveThemeChoice({ ...base, serverChoice: 'contrast' }).applied, 'contrast')
  assert.equal(resolveThemeChoice({ ...base, serverChoice: 'team-default' }).applied, 'forest')
})
test('private selection cannot transfer across accounts or teams', () => {
  assert.equal(resolveThemeChoice({ ...base, localChoice: custom }).applied, 'forest')
  assert.equal(resolveThemeChoice({ ...base, serverChoice: custom, availableCustomThemes: [] }).applied, 'forest')
  assert.equal(resolveThemeChoice({ ...base, serverChoice: custom }).applied, custom)
})
