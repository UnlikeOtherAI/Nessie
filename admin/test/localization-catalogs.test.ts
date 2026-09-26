import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogs } from '../src/i18n/catalogs'
import { LANGUAGES } from '../src/i18n/languages'
import { taskSetReasonCodes } from '../src/components/features/task-sets/presentation'

const leafPaths = (value: unknown, prefix = ''): string[] => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix]
  return Object.entries(value).flatMap(([key, child]) =>
    leafPaths(child, prefix ? `${prefix}.${key}` : key))
}

test('every supported language has the same registered catalog keys', () => {
  const expected = leafPaths(catalogs['en-GB']).sort()
  for (const { code } of LANGUAGES) {
    assert.deepEqual(leafPaths(catalogs[code]).sort(), expected, `${code} catalog keys`)
  }
})

test('language codes and native names are unique and include British English source', () => {
  assert.equal(new Set(LANGUAGES.map(({ code }) => code)).size, LANGUAGES.length)
  assert.equal(new Set(LANGUAGES.map(({ nativeName }) => nativeName)).size, LANGUAGES.length)
  assert.equal(LANGUAGES[0]?.code, 'en-GB')
  assert.ok(LANGUAGES.every(({ emoji }) => emoji.length > 0))
})

test('task set catalogs cover every exposed status and known processor reason', () => {
  const source = catalogs['en-GB'].taskSets as Record<string, unknown>
  const statuses = source.statuses as Record<string, string>
  const reasons = source.reasons as Record<string, string>
  assert.deepEqual(Object.keys(statuses).sort(), [
    'blocked', 'blocked_dependency', 'cancelled', 'completed', 'draft', 'failed', 'importing',
    'pending', 'paused', 'ready', 'running', 'skipped', 'waiting',
  ].sort())
  assert.deepEqual(Object.keys(reasons).filter((key) => key !== 'unknown').sort(), taskSetReasonCodes.sort())
  for (const { code } of LANGUAGES) {
    const taskSets = catalogs[code].taskSets as Record<string, unknown>
    assert.deepEqual(Object.keys(taskSets.statuses as object).sort(), Object.keys(statuses).sort(), `${code} statuses`)
    assert.deepEqual(Object.keys(taskSets.reasons as object).sort(), Object.keys(reasons).sort(), `${code} reasons`)
  }
})

test('connected-account Google capabilities have labels and descriptions in every language', () => {
  const source = catalogs['en-GB'].settingsConnections as {
    googleCapability: Record<string, { label: string; description: string }>
  }
  const expectedIds = [
    'calendar.freebusy', 'calendar.read', 'calendar.write', 'contacts.read',
    'gmail.compose', 'gmail.modify', 'gmail.read', 'gmail.send', 'meet.create',
  ]
  assert.deepEqual(Object.keys(source.googleCapability).sort(), expectedIds)
  for (const { code } of LANGUAGES) {
    const localized = catalogs[code].settingsConnections as typeof source
    assert.deepEqual(Object.keys(localized.googleCapability).sort(), expectedIds, `${code} capability IDs`)
    for (const [id, copy] of Object.entries(localized.googleCapability)) {
      assert.ok(copy.label.trim(), `${code} ${id} label`)
      assert.ok(copy.description.trim(), `${code} ${id} description`)
    }
  }
})
