import { detectSecrets } from '@nessie/schemas'

// Stop the wrapper's plain-text scanner joining URL or PEM fragments across JSON fields.
export const escapeDevT3Json = (json: string) =>
  json.replaceAll('://', ':\\/\\/').replaceAll('-----BEGIN', '\\u002d----BEGIN')

export function safeDevT3Field(value: string) {
  if (value === '[redacted]' || detectSecrets(value).length) return false
  const encoded = JSON.stringify(value)
  // Closing punctuation can complete a credential ending at @. Escaping can also
  // remove the scanner's URL path exemption, so check both forms.
  for (const text of new Set([encoded, escapeDevT3Json(encoded)])) {
    if (detectSecrets(text).length || detectSecrets(text + '}').length) return false
  }
  return true
}
