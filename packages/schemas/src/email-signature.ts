import { z } from 'zod'

import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { EMAIL_MEDIA_LIMITS } from './email-media.js'

export {
  EmailInlineImageSchema as SignatureInlineImageSchema,
  EmailInlineImagesSchema as SignatureInlineImagesSchema,
  type EmailInlineImage as SignatureInlineImage,
} from './email-media.js'

/**
 * Company email signature: one organisation-wide template, admin-managed, that
 * every enabled outgoing email carries. The template is Markdown with merge
 * fields written as `{ALL_CAPS_KEY}`; two keys resolve automatically
 * (FULL_NAME, EMAIL) and every other key is a field an admin defined, whose
 * value each person fills in once. A line whose every merge field resolved
 * empty is dropped from the rendered signature, so a person without a phone
 * does not sign off with a dangling "Tel:".
 *
 * When an agent answers on its own, the mailbox's setting decides the
 * identity: a chosen person's details, or the agent's own name with
 * FULL_NAME → the agent's display name, POSITION → the mailbox's agent
 * subtitle, EMAIL → the sending address, and every per-person field empty.
 */

export const SIGNATURE_PICTURE_UPLOAD_MAX_KB = 500
export const SIGNATURE_PICTURE_UPLOAD_MAX_BYTES = SIGNATURE_PICTURE_UPLOAD_MAX_KB * 1000

/** `{MOBILE_PHONE}`-style key: ASCII caps, digits and underscores, starting with a letter. */
export const SignatureFieldKeySchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]{0,63}$/)
export type SignatureFieldKey = z.infer<typeof SignatureFieldKeySchema>

/** Keys the renderer resolves itself; they are never per-person values. */
export const SIGNATURE_BUILTIN_FIELD_KEYS = ['FULL_NAME', 'EMAIL'] as const
export type SignatureBuiltinFieldKey = (typeof SIGNATURE_BUILTIN_FIELD_KEYS)[number]

/** An admin-defined merge field: the key the template carries and the label the fill-in form shows. */
export const SignatureFieldSchema = z
  .object({
    id: NonEmptyStringSchema,
    key: SignatureFieldKeySchema,
    /** What the form asks for — "Position", "Mobile phone". */
    label: NonEmptyStringSchema.max(120),
    position: z.number().int().min(0),
  })
  .strict()
export type SignatureField = z.infer<typeof SignatureFieldSchema>

const signatureDesignLink = z.string().max(EMAIL_MEDIA_LIMITS.linkCharacters)
  .url().regex(/^(?:https?:\/\/|mailto:|tel:)\S+$/i).nullable()

export const SignatureDesignSchema = z.object({
  layout: z.enum(['stacked', 'sideBySide']),
  logo: z.object({
    attachmentId: z.string().uuid(),
    width: z.number().int().min(24).max(300),
    link: signatureDesignLink,
  }).strict().nullable(),
  accentColor: z.string().regex(/^#[0-9a-f]{6}$/i).length(7).nullable(),
  divider: z.boolean(),
  banner: z.object({
    attachmentId: z.string().uuid(),
    description: z.string().max(EMAIL_MEDIA_LIMITS.descriptionCharacters),
    link: signatureDesignLink,
  }).strict().nullable(),
  smallPrint: z.string().max(2000),
}).strict()
export type SignatureDesign = z.infer<typeof SignatureDesignSchema>

export const DEFAULT_SIGNATURE_DESIGN: SignatureDesign = {
  layout: 'stacked',
  logo: null,
  accentColor: null,
  divider: false,
  banner: null,
  smallPrint: '',
}

export const SignatureTemplateSchema = z
  .object({
    /** Markdown with `{KEY}` merge fields; images are `/api/attachments/<id>` uploads. */
    bodyMarkdown: z.string().max(20000),
    design: SignatureDesignSchema.nullable(),
    applyToAll: z.boolean(),
    updatedAt: TimestampSchema.nullable(),
  })
  .strict()
export type SignatureTemplate = z.infer<typeof SignatureTemplateSchema>

export const hasSignatureContent = ({ bodyMarkdown, design }: Pick<SignatureTemplate, 'bodyMarkdown' | 'design'>) =>
  Boolean(bodyMarkdown.trim() || design?.logo || design?.banner || design?.smallPrint.trim())

const SignatureImagesSchema = z.array(z.object({
  attachmentId: z.string().uuid(),
  imageId: z.string().uuid(),
  publicUrl: z.string().url().optional(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
}).strict())

export const SignatureScopeSchema = z.enum(['organization', 'team'])
export const NamedSignatureBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  bodyMarkdown: z.string().max(20000),
  design: SignatureDesignSchema.nullable(),
}).strict().refine(hasSignatureContent, { message: 'Add signature text or a picture.' })
export const CreateNamedSignatureBodySchema = z.object({
  scope: SignatureScopeSchema,
  template: NamedSignatureBodySchema,
}).strict()
export type NamedSignatureBody = z.infer<typeof NamedSignatureBodySchema>

export const NamedSignatureSchema = SignatureTemplateSchema.omit({ applyToAll: true }).extend({
  id: z.string().uuid(),
  name: z.string(),
  scope: SignatureScopeSchema,
}).strict()
export type NamedSignature = z.infer<typeof NamedSignatureSchema>

export const SignatureChoiceSchema = z.object({ signatureId: z.string().uuid().nullable() }).strict()
export const SignatureCatalogSchema = SignatureChoiceSchema.extend({
  canManageOrganization: z.boolean(),
  canManageTeam: z.boolean(),
  canChoose: z.boolean(),
  templates: z.array(NamedSignatureSchema),
  images: SignatureImagesSchema,
}).strict()
export type SignatureCatalog = z.infer<typeof SignatureCatalogSchema>

/** GET /api/v1/comms/email-signature — readable by every signed-in member of the organisation. */
export const SignatureOverviewSchema = z
  .object({
    template: SignatureTemplateSchema,
    fields: z.array(SignatureFieldSchema),
    /** Whether the caller may edit the template and fields (org owner/admin). */
    canManage: z.boolean(),
    coverage: z.object({
      addresses: z.number().int().nonnegative(),
      signing: z.number().int().nonnegative(),
    }).strict().nullable(),
    images: SignatureImagesSchema.optional(),
  })
  .strict()
export type SignatureOverview = z.infer<typeof SignatureOverviewSchema>

/** PUT /api/v1/comms/email-signature/template (admin). */
export const UpdateSignatureTemplateBodySchema = z
  .object({
    bodyMarkdown: z.string().max(20000),
    design: SignatureDesignSchema.nullable().optional(),
    applyToAll: z.boolean().optional(),
  })
  .strict()
export type UpdateSignatureTemplateBody = z.infer<typeof UpdateSignatureTemplateBodySchema>

/**
 * POST /api/v1/comms/email-signature/fields (admin). The server derives the key from
 * the label (uppercased ASCII, diacritics folded, runs of other characters
 * collapsed to `_`), suffixing `_2`, `_3`… when taken; `key` pins it instead.
 */
export const CreateSignatureFieldBodySchema = z
  .object({
    label: NonEmptyStringSchema.max(120),
    key: SignatureFieldKeySchema.optional(),
  })
  .strict()
export type CreateSignatureFieldBody = z.infer<typeof CreateSignatureFieldBodySchema>

/** PATCH /api/v1/comms/email-signature/fields/:fieldId (admin). The key never changes — templates carry it. */
export const UpdateSignatureFieldBodySchema = z
  .object({
    label: NonEmptyStringSchema.max(120).optional(),
    position: z.number().int().min(0).optional(),
  })
  .strict()
export type UpdateSignatureFieldBody = z.infer<typeof UpdateSignatureFieldBodySchema>

/**
 * GET/PUT /api/v1/comms/email-signature/values/:userId — the fill-in form. A person
 * reads and writes their own; an organisation owner/admin anyone's in the
 * organisation. Values are plain text, keyed by field key; an absent or empty
 * value drops its template line.
 */
export const SignatureValuesSchema = z
  .object({
    userId: NonEmptyStringSchema,
    values: z.record(SignatureFieldKeySchema, z.string().max(500)),
  })
  .strict()
export type SignatureValues = z.infer<typeof SignatureValuesSchema>

export const UpdateSignatureValuesBodySchema = z
  .object({ values: z.record(SignatureFieldKeySchema, z.string().max(500)) })
  .strict()
export type UpdateSignatureValuesBody = z.infer<typeof UpdateSignatureValuesBodySchema>

/** Who a signature names when an agent sends without a person pressing Send. */
export const SignatureAgentIdentitySchema = z.enum(['person', 'agent'])
export type SignatureAgentIdentity = z.infer<typeof SignatureAgentIdentitySchema>

/**
 * One mailbox's signature settings — the same shape for a connected mailbox
 * or Gmail account (`GET/PUT /api/v1/identity/accounts/:accountId/signature`) and for a
 * hosted agent mailbox (carried on the agent-mailbox read and PATCH).
 */
export const MailboxSignatureSettingsSchema = z
  .object({
    /** The "use the company signature" switch. */
    enabled: z.boolean(),
    source: z.enum(['company', 'address']).optional(),
    canManage: z.boolean().optional(),
    /** Autonomous agent replies: a person's contact details, or the agent itself. */
    agentIdentity: SignatureAgentIdentitySchema,
    /** Whose details autonomous replies carry while `agentIdentity` is `person`. */
    contactUserId: NonEmptyStringSchema.nullable(),
    /**
     * The line under the agent's name while `agentIdentity` is `agent`;
     * null renders the localized default ("Your AI colleague — yes, really").
     */
    agentSubtitle: z.string().max(200).nullable(),
  })
  .strict()
export type MailboxSignatureSettings = z.infer<typeof MailboxSignatureSettingsSchema>

/** PUT body: any subset, merged into the stored settings. */
export const UpdateMailboxSignatureSettingsBodySchema = z
  .object({
    /** Null returns the switch to the organisation's default. */
    enabled: z.boolean().nullable().optional(),
    agentIdentity: SignatureAgentIdentitySchema.optional(),
    contactUserId: NonEmptyStringSchema.nullable().optional(),
    agentSubtitle: z.string().max(200).nullable().optional(),
  })
  .strict()
export type UpdateMailboxSignatureSettingsBody = z.infer<typeof UpdateMailboxSignatureSettingsBodySchema>

export const DEFAULT_MAILBOX_SIGNATURE_SETTINGS: MailboxSignatureSettings = {
  enabled: false,
  agentIdentity: 'agent',
  contactUserId: null,
  agentSubtitle: null,
}

/**
 * Derive a merge-field key from a label the way the server does, so the admin
 * UI can show the key as it is typed: Unicode letters folded to ASCII where
 * possible, uppercased, every other run collapsed to one underscore.
 */
export const signatureFieldKeyFromLabel = (label: string): string => {
  const folded = label
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
  const collapsed = folded.replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  const keyed = /^[A-Z]/.test(collapsed) ? collapsed : collapsed ? `F_${collapsed}` : ''
  return keyed.slice(0, 64)
}

/**
 * Matches a `{KEY}` merge token in stored template Markdown. The WYSIWYG
 * editor's serializer escapes Markdown punctuation, so a token written as
 * `{FULL_NAME}` is stored as `\{FULL\_NAME\}` — the pattern tolerates a
 * backslash before any character of the token, and `signatureTokenKey`
 * strips them back out. Renderers must replace via this pattern (never a
 * bare `/\{KEY\}/`), and validate the cleaned key with `signatureTokenKey`.
 */
export const signatureTokenPattern = (): RegExp => /\\?\{((?:\\?[A-Z0-9_])+)\\?\}/g

/** The merge-field key a matched token names, or null when it is not one. */
export const signatureTokenKey = (raw: string): string | null => {
  const cleaned = raw.replace(/\\/g, '')
  return /^[A-Z][A-Z0-9_]{0,63}$/.test(cleaned) ? cleaned : null
}

/** Canonical token spelling: every escaped `\{FULL\_NAME\}` becomes `{FULL_NAME}`. */
export const normalizeSignatureTokens = (bodyMarkdown: string): string =>
  bodyMarkdown.replace(signatureTokenPattern(), (match, raw: string) => {
    const key = signatureTokenKey(raw)
    return key ? `{${key}}` : match
  })

/** Every `{KEY}` a template mentions, in order of first appearance. */
export const signatureTemplateKeys = (bodyMarkdown: string): string[] => {
  const keys: string[] = []
  for (const match of bodyMarkdown.matchAll(signatureTokenPattern())) {
    const key = match[1] ? signatureTokenKey(match[1]) : null
    if (key && !keys.includes(key)) keys.push(key)
  }
  return keys
}
