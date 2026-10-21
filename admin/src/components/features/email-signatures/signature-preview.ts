import { signatureTemplateKeys, type SignatureField } from '@nessie/schemas'

/**
 * Client-side mirror of the server renderer's substitution rules, so what the
 * preview shows is what a recipient gets: `{KEY}` tokens are replaced with the
 * identity's values, and a line whose every token resolved empty is dropped
 * whole (nobody signs off with a dangling "Tel:"). The server renders the
 * authoritative copy at send time; this exists only to draw previews.
 */

export type SignatureIdentity = {
  /** `{FULL_NAME}`. */
  fullName: string
  /** `{EMAIL}`. */
  email: string
  /** Custom-field values by key; POSITION, PHONE and anything an admin added. */
  values: Record<string, string>
}

export const substituteSignature = (bodyMarkdown: string, identity: SignatureIdentity): string => {
  const resolve = (key: string): string => {
    if (key === 'FULL_NAME') return identity.fullName
    if (key === 'EMAIL') return identity.email
    return identity.values[key] ?? ''
  }
  return bodyMarkdown
    .split('\n')
    .filter((line) => {
      const keys = signatureTemplateKeys(line)
      if (keys.length === 0) return true
      // Keep the line while any token resolves, or it carries words of its own.
      const stripped = line.replace(/\{[A-Z][A-Z0-9_]{0,63}\}/g, '').replace(/[^\p{L}\p{N}]+/gu, '')
      return stripped.length > 0 || keys.some((key) => resolve(key).trim().length > 0)
    })
    .map((line) => line.replace(/\{([A-Z][A-Z0-9_]{0,63})\}/g, (_match, key: string) => resolve(key)))
    .join('\n')
}

/**
 * A sample identity for the template editor's preview: the admin's own name
 * and address, their stored values where they filled them, and the field's
 * label as a visible stand-in where they did not — so every line of the
 * template stays visible while it is being written.
 */
export const sampleIdentity = (
  fields: SignatureField[],
  me: { fullName: string; email: string },
  stored: Record<string, string>,
): SignatureIdentity => {
  const values: Record<string, string> = {}
  for (const field of fields) {
    const own = stored[field.key]?.trim()
    values[field.key] = own && own.length > 0 ? own : field.label
  }
  return { fullName: me.fullName, email: me.email, values }
}
