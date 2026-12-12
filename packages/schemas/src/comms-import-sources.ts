import { z } from 'zod'

/**
 * Where an import can read people from besides a file
 * (docs/standards/comms-contact-lists.md → "Import sources"). Mailchimp and
 * LinkedIn are a sign-in held only while the import reads; HubSpot is the
 * team's own connection.
 */
export const COMMS_IMPORT_SOURCE_PROVIDERS = ['mailchimp', 'linkedin'] as const
export const CommsImportSourceProviderSchema = z.enum(COMMS_IMPORT_SOURCE_PROVIDERS)
export type CommsImportSourceProvider = z.infer<typeof CommsImportSourceProviderSchema>

/**
 * What the person can do about HubSpot here: read from the team's connection,
 * nothing because the team's records are HubSpot's already, connect it first,
 * or ask someone who may.
 */
export const CommsImportHubSpotStateSchema = z.enum(['ready', 'is_crm', 'not_connected', 'forbidden'])
export type CommsImportHubSpotState = z.infer<typeof CommsImportHubSpotStateSchema>

export const CommsImportSourcesSchema = z.object({
  /** The instance has an app registered with the service, so a sign-in can start. */
  mailchimp: z.object({ available: z.boolean() }).strict(),
  linkedin: z.object({ available: z.boolean() }).strict(),
  hubspot: z.object({
    state: CommsImportHubSpotStateSchema,
    /** The connected portal's id, for the person to recognise it by. */
    account: z.string().nullable(),
  }).strict(),
  /** A model is configured, so pasted text can be read. */
  text: z.object({ available: z.boolean() }).strict(),
}).strict()
export type CommsImportSources = z.infer<typeof CommsImportSourcesSchema>

export const CommsImportSourceStartSchema = z.object({
  authorizeUrl: z.string().url(),
  sessionId: z.string().uuid(),
}).strict()
export type CommsImportSourceStart = z.infer<typeof CommsImportSourceStartSchema>

/** Why a sign-in ended without access, in terms the person can act on. */
export const CommsImportSourceFailureSchema = z.enum(['denied', 'provider_error'])
export type CommsImportSourceFailure = z.infer<typeof CommsImportSourceFailureSchema>

export const CommsImportSourceSessionSchema = z.object({
  id: z.string().uuid(),
  provider: CommsImportSourceProviderSchema,
  status: z.enum(['pending', 'authorized', 'failed', 'expired', 'closed']),
  failure: CommsImportSourceFailureSchema.nullable(),
  /** What the service calls the signed-in account; never a credential. */
  account: z.string().nullable(),
}).strict()
export type CommsImportSourceSession = z.infer<typeof CommsImportSourceSessionSchema>

/** A Mailchimp audience or a HubSpot list, with how many people it holds. */
export const CommsImportSourceChoiceSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().max(300),
  count: z.number().int().nonnegative().nullable(),
}).strict()
export type CommsImportSourceChoice = z.infer<typeof CommsImportSourceChoiceSchema>

export const CommsImportSourceChoicesSchema = z.object({
  choices: z.array(CommsImportSourceChoiceSchema).max(500),
}).strict()
export type CommsImportSourceChoices = z.infer<typeof CommsImportSourceChoicesSchema>
