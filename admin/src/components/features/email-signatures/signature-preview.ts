import { signatureTemplateKeys, type SignatureField } from '@nessie/schemas'

export type SignatureIdentity = {
  fullName: string
  email: string
  values: Record<string, string>
}

export const sampleIdentity = (
  bodyMarkdown: string,
  fields: readonly SignatureField[],
  identity: SignatureIdentity,
  labels: { fullName: string; email: string },
): SignatureIdentity => {
  const fieldsByKey = new Map(fields.map(({ key, label }) => [key, label]))
  const values = Object.fromEntries(signatureTemplateKeys(bodyMarkdown).map((key) => [
    key, identity.values[key]?.trim() || fieldsByKey.get(key) || `{${key}}`,
  ]))
  return { fullName: identity.fullName.trim() || labels.fullName, email: identity.email.trim() || labels.email, values }
}
