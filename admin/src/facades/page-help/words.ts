import type { HelpText } from './model'

/**
 * Reads the written help straight from the language files, for an app that has no i18next where it draws
 * Help. `catalog` returns one namespace. Written help has no plurals, so a path and its values are enough.
 */
export const catalogText = (catalog: (namespace: string) => unknown): HelpText => (address, values = {}) => {
  const split = address.indexOf(':')
  const found = address.slice(split + 1).split('.').reduce<unknown>((within, key) =>
    typeof within === 'object' && within !== null ? (within as Record<string, unknown>)[key] : undefined,
  catalog(address.slice(0, split)))
  if (typeof found !== 'string') throw new Error(`Help has no words for ${address}`)
  return found.replace(/\{\{\s*(\w+)\s*\}\}/g, (written, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : written)
}
