import { stableStringify } from '@nessie/db'
import type { SmsDocument } from '@prisma/client'
import { z } from 'zod'
import type { SmsRequirement } from './sms-regulatory-requirements.js'

/** Reuse the uploaded registration with the attributes requested by this regulation. Only missing
 * name and registration-number attributes can come from the application's own answers. */
export const smsApplicationDocuments = (requirements: SmsRequirement[], fields: Record<string, string>,
  documents: SmsDocument[]) => {
  const registration = 'business_registration'
  const types = requirements.flatMap((slot) => slot.documentTypes).filter((type) => type.value === registration)
  if (!types.length) return documents
  const keys = new Set(types.flatMap((type) => type.fields.map((field) => field.key)))
  return documents.map((document) => {
    if (document.kind !== registration || !document.attachmentId) return document
    const source = z.record(z.unknown()).safeParse(document.attributes)
    if (!source.success) return document
    const attributes: Record<string, unknown> = {}
    for (const key of keys) {
      const saved = source.data[key]
      if (saved !== undefined) attributes[key] = saved
      else if ((key === 'business_registration_number' || key === 'business_name') && fields[key]?.trim()) {
        attributes[key] = fields[key].trim()
      }
    }
    if (stableStringify(attributes) === stableStringify(source.data)) return document
    return { ...document, attributes, providerSid: null, applicationSpecific: true }
  })
}
