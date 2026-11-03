import assert from 'node:assert/strict'
import i18n, { initializeLocalization } from '../../src/i18n/i18n.js'
import { LANGUAGES } from '../../src/i18n/languages.js'
import { catalogs } from './catalogs.js'

type Namespace = keyof typeof catalogs['en-GB']

// The app loads one language at a time; tests compare several, so every
// catalogue is made resident up front, as a bundle with all seven once was.
export const loadAllTestLanguages = async (): Promise<void> => {
  await initializeLocalization()
  await i18n.loadLanguages(LANGUAGES.map(({ code }) => code))
}

export const initializeTestLocalization = async (): Promise<void> => {
  await loadAllTestLanguages()
  await i18n.changeLanguage('en-GB')
}

const getCatalogValue = (namespace: Namespace, key: string): unknown => {
  let value: unknown = catalogs['en-GB'][namespace]
  for (const part of key.split('.')) {
    if (typeof value !== 'object' || value === null || !(part in value)) return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return value
}

export const assertTranslationCall = (
  source: string,
  namespace: Namespace,
  key: string,
  meaning?: RegExp,
): void => {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  assert.match(source, new RegExp(`t\\(\\s*['"]${escapedKey}['"]`), `source should use ${namespace}:${key}`)
  const value = getCatalogValue(namespace, key)
  assert.notEqual(value, undefined, `missing en-GB catalog entry ${namespace}:${key}`)
  if (meaning) {
    assert.equal(typeof value, 'string', `${namespace}:${key} should be a string`)
    assert.match(value as string, meaning, `${namespace}:${key} should retain its meaning`)
  }
}

export const catalogText = (namespace: Namespace, key: string): string => {
  const value = getCatalogValue(namespace, key)
  assert.equal(typeof value, 'string', `${namespace}:${key} should be a string`)
  return value as string
}
