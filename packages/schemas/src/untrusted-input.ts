import { JEV_MODEL_ID } from './decision-model.js'
import { z } from 'zod'

export const UNTRUSTED_INPUT_TOPIC = 'trigger.untrusted-input'
export const UNTRUSTED_INPUT_BYTES = 16 * 1024
export const UNTRUSTED_INPUT_RETENTION_MS = 7 * 86_400_000

const slug = z.string().regex(/^[a-z][a-z0-9_]{0,62}$/).refine(value =>
  value !== 'constructor' && value !== 'prototype')
const category = z.string().trim().min(1).max(48).regex(/^[\p{L}\p{M}\p{N} _-]+$/u)

/** All field names and all possible text values are chosen by the person arming the trigger. */
export const UntrustedInputSettingsSchema = z.object({
  categories: z.array(category).min(2).max(8).refine(items => new Set(items).size === items.length),
  crm: z.object({
    objectType: slug,
    titleField: slug,
    categoryField: slug,
  }).strict().refine(crm => crm.titleField !== crm.categoryField).optional(),
}).strict()

export type UntrustedInputSettings = z.infer<typeof UntrustedInputSettingsSchema>

// Presence reserves this route even when a stored configuration is damaged.
export const isUntrustedInput = (config: unknown): config is { untrustedInput: unknown } =>
  typeof config === 'object' && config !== null && Object.hasOwn(config, 'untrustedInput')

export const UntrustedInputJobSchema = z.object({
  deliveryId: z.string().uuid(),
  operation: z.enum(['screen', 'expire']),
}).strict()

export const UntrustedInputReceiptSchema = z.object({
  kind: z.literal('untrustedInput'),
  outcome: z.enum(['pending', 'clear', 'suspicious', 'uncertain', 'unavailable', 'inactive', 'crmCreated', 'crmUnconfirmed']),
  category: category.optional(),
  recordId: z.string().uuid().optional(),
  rubric: z.literal(1),
  model: z.enum(['typesafe-ai/jev', JEV_MODEL_ID]),
}).strict()
export type UntrustedInputReceipt = z.infer<typeof UntrustedInputReceiptSchema>
