import assert from 'node:assert/strict'
import { catalogs } from '../../src/i18n/catalogs.js'

type Namespace = keyof typeof catalogs['en-GB']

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
