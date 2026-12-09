import { devStrings } from './strings.generated'

/**
 * A string from the Dev catalogue, which keeps the admin's own keys and
 * wording, with `{{name}}` placeholders filled in.
 */
export const devText = (palette: Record<string, string>, key: string, values: Record<string, string> = {}): string => {
  const copies = Object.hasOwn(devStrings, key) ? devStrings[key] : undefined
  const requested = palette.language ?? 'en-GB'
  const copy = copies?.[requested] ?? copies?.['en-GB'] ?? key
  return Object.entries(values).reduce((text, [name, value]) => text.split('{{' + name + '}}').join(value), copy)
}

/** `key_one`, `key_few` or `key_other` for a count. Hermes has no Intl.PluralRules. */
export const devCount = (palette: Record<string, string>, key: string, count: number): string => {
  const language = (palette.language ?? 'en-GB').split('-')[0]
  const form = count === 1 ? 'one' : language === 'cs' && count >= 2 && count <= 4 ? 'few' : 'other'
  return devText(palette, key + '_' + form, { count: String(count) })
}

/**
 * A code the server sent, in words. A code from a newer server has no words
 * yet, so it is shown as it came rather than as a catalogue key.
 */
export const devWord = (palette: Record<string, string>, group: string, code: string): string => {
  const key = group + '.' + code
  return Object.hasOwn(devStrings, key) ? devText(palette, key) : code.replace(/_/g, ' ')
}

export const hasDevText = (key: string): boolean => Object.hasOwn(devStrings, key)
