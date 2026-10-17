import { NEWSLETTER_SIGNUP_EMAIL_TAG } from '@nessie/schemas'

/** What a team's CRM authority says about where a person's name and address are kept. */
export type SignupRecordAuthority = {
  displayNameAttribute: string | null
  emailAttribute: string | null
  provider: 'deepcrm' | 'hubspot'
}

/**
 * The record a signup asks the CRM to make, from what the person typed, by
 * each field's property (docs/standards/newsletter-signup-forms.md). A
 * property two fields name — a given and a family name — takes their values
 * joined in field order; the email property (the authority's `emailAttribute`,
 * else the email field's own) takes the address; every other property the
 * value as typed, which the intake has already trimmed and held to the
 * field's options. Only the form's own fields are read, so nothing else a
 * submit carried — the honeypot among it — reaches the CRM.
 *
 * On DeepCRM a person's name is a `personal_name`, written `{ full }`, and a
 * person-kind type keeps everybody under a name: a form that asks for none
 * gives the address as the name, as a confirmed signup was always added.
 * A contact form's fields are read the same way, and one that names no
 * property is kept on its submission only.
 */
export const signupRecordValues = (
  authority: SignupRecordAuthority,
  fields: ReadonlyArray<{ propertyKey: string | null; tag: string }>,
  input: { email: string; values: Readonly<Record<string, string>> },
): Record<string, unknown> => {
  const asked = new Map<string, number>()
  const parts = new Map<string, string[]>()
  let emailKey = authority.emailAttribute
  for (const field of fields) {
    if (field.tag === NEWSLETTER_SIGNUP_EMAIL_TAG) {
      emailKey ??= field.propertyKey
      continue
    }
    if (field.propertyKey === null) continue
    asked.set(field.propertyKey, (asked.get(field.propertyKey) ?? 0) + 1)
    const value = input.values[field.tag]?.trim()
    if (value) parts.set(field.propertyKey, [...(parts.get(field.propertyKey) ?? []), value])
  }
  const deepCrm = authority.provider === 'deepcrm'
  const isName = (key: string): boolean =>
    deepCrm && (key === authority.displayNameAttribute || (asked.get(key) ?? 0) > 1)
  const data: Record<string, unknown> = {}
  for (const [key, values] of parts) data[key] = isName(key) ? { full: values.join(' ') } : values.join(' ')
  if (emailKey) data[emailKey] = input.email
  if (deepCrm && authority.displayNameAttribute && !(authority.displayNameAttribute in data)) {
    data[authority.displayNameAttribute] = { full: input.email }
  }
  return data
}
