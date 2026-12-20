import { z } from 'zod'
import { ClientAddressSchema, ClientMoneySchema, ClientPersonalNameSchema } from './clients-composites.js'
import { ClientCalendarDateSchema, ClientOpeningHoursSchema } from './clients-opening-hours.js'
import { clientJsonForm, clientJsonValueValid } from './clients-json-form.js'
import { normaliseDomain } from './email-domain.js'

export type ClientFieldShape = {
  type: string; multiple: boolean; required: boolean;
  options: { value: string }[]; config?: Record<string, unknown>; targetObjectIds?: string[]
}
export const ClientRecordReferenceSchema = z.object({
  objectId: z.string().min(1).max(200), recordId: z.string().min(1).max(200),
  displayName: z.string().max(4000).optional(),
}).strict()
export const clientFieldValueValid = (field: ClientFieldShape, value: unknown): boolean => {
  if (value === null) return !field.required
  const values = field.multiple ? value : [value]
  if (!Array.isArray(values) || values.length > 200 || (field.required && values.length === 0)) return false
  const scalar = (item: unknown): boolean => {
    if (field.type === 'personal_name') return ClientPersonalNameSchema.safeParse(item).success
    if (field.type === 'location') return ClientAddressSchema.safeParse(item).success
    if (field.type === 'currency') return ClientMoneySchema.safeParse(item).success
      && (!field.config?.fixedCurrency || (item as { currency: string }).currency === field.config.fixedCurrency)
    if (field.type === 'hours') return ClientOpeningHoursSchema.safeParse(item).success
    if (field.type === 'reference') {
      const parsed = ClientRecordReferenceSchema.safeParse(item)
      return parsed.success && Boolean(field.targetObjectIds?.includes(parsed.data.objectId))
    }
    if (field.type === 'json') {
      const node = clientJsonForm(field.config?.schema)
      return node !== null && clientJsonValueValid(node, item)
    }
    if (field.type === 'number') return typeof item === 'number' && Number.isFinite(item)
    if (field.type === 'boolean') return typeof item === 'boolean'
    if (field.type === 'unsupported' || typeof item !== 'string' || item.length > 4000
      || (field.required && !item.trim())) return false
    if (field.type === 'decimal') return /^-?(0|[1-9]\d*)(\.\d{1,4})?$/.test(item) && item.length <= 100
    if (field.type === 'email') return z.string().email().safeParse(item).success
    if (field.type === 'url') return z.string().url().safeParse(item).success
    if (field.type === 'date') return ClientCalendarDateSchema.safeParse(item).success
    if (field.type === 'datetime') return z.string().datetime({ offset: true }).safeParse(item).success
    if (field.type === 'select') return field.options.some((option) => option.value === item)
    if (field.type === 'text' && field.config?.nativeType === 'domain') return normaliseDomain(item).ok
    return ['text', 'textarea', 'phone'].includes(field.type)
  }
  return values.every(scalar)
}

export const clientCompositeTypes = ['personal_name', 'location', 'currency', 'hours', 'json'] as const
/** A malformed/redacted composite is readable but cannot safely be round-tripped by the form. */
export const clientFieldValueEditable = (field: ClientFieldShape, value: unknown): boolean => {
  if (field.type === 'json' && !clientJsonForm(field.config?.schema)) return false
  return ![...clientCompositeTypes, 'number', 'reference', 'decimal'].some((type) => type === field.type) || value == null
    || clientFieldValueValid({ ...field, required: false }, value)
}
