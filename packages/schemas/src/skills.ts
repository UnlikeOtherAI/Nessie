import { z } from 'zod'

/**
 * The skills directory (docs/standards/skills.md). A skill is a named way of
 * doing a kind of work: a description the picker reads, Markdown instructions
 * the agent follows, text reference files it can open, the tools it wants
 * ready and the rules it can be checked against. It runs nothing and grants
 * nothing. These are the bounds every writer — the routes, the worker's tools,
 * the Designer and the `SKILL.md` importer — validates against.
 */

export const SKILL_NAME_MAX_LENGTH = 80
export const SKILL_DESCRIPTION_MAX_LENGTH = 300
/** UTF-8 bytes of the Markdown instructions, the artifact's source. */
export const SKILL_INSTRUCTIONS_MAX_BYTES = 16_000
export const SKILL_TOOL_IDS_MAX = 12
export const SKILL_RULES_MAX = 40
export const SKILL_RULE_MAX_LENGTH = 600
/** Reference files: text only, each bounded, at most this many per skill. */
export const SKILL_REFERENCES_MAX = 10
export const SKILL_REFERENCE_MAX_BYTES = 64 * 1024
export const SKILL_SLUG_MAX_LENGTH = 80

const textEncoder = new TextEncoder()
export const utf8ByteLength = (value: string): number => textEncoder.encode(value).length

export const SkillKindSchema = z.enum(['curated', 'custom'])
export type SkillKind = z.infer<typeof SkillKindSchema>

/** Lowercase words joined by single hyphens; what a `SKILL.md` names itself. */
export const SKILL_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const SkillSlugSchema = z.string().min(1).max(SKILL_SLUG_MAX_LENGTH).regex(
  SKILL_SLUG_PATTERN,
  'A slug is lowercase letters, digits and single hyphens',
)

/** Derive a slug from a name; empty when the name holds nothing usable. */
export const slugifySkillName = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SKILL_SLUG_MAX_LENGTH)
    .replace(/-+$/g, '')

/** An operation id, or a whole capability as `group:<id>`; a request, never a grant. */
export const SkillToolIdSchema = z.string().trim().min(1).max(120)
  .regex(/^(?:group:)?[a-z0-9][a-z0-9_.:-]*$/i, 'A tool id is an operation id or group:<id>')

export const SkillRuleSchema = z.string().trim().min(1).max(SKILL_RULE_MAX_LENGTH)

export const SkillNameSchema = z.string().trim().min(1).max(SKILL_NAME_MAX_LENGTH)
export const SkillDescriptionSchema = z.string().trim().min(1).max(SKILL_DESCRIPTION_MAX_LENGTH)
export const SkillInstructionsSchema = z.string().refine(
  (value) => value.trim().length > 0,
  'Instructions are required',
).refine(
  (value) => utf8ByteLength(value) <= SKILL_INSTRUCTIONS_MAX_BYTES,
  `Instructions are limited to ${SKILL_INSTRUCTIONS_MAX_BYTES.toLocaleString('en-GB')} bytes`,
)

const uniqueStrings = (values: string[]): boolean => new Set(values).size === values.length

export const SkillToolIdsSchema = SkillToolIdSchema.array().max(SKILL_TOOL_IDS_MAX)
  .refine(uniqueStrings, 'Each tool is listed once')
export const SkillRulesSchema = SkillRuleSchema.array().max(SKILL_RULES_MAX)

/** What the author writes; the same fields a `SKILL.md` carries. */
export const SkillContentSchema = z.object({
  name: SkillNameSchema,
  description: SkillDescriptionSchema,
  instructions: SkillInstructionsSchema,
  toolIds: SkillToolIdsSchema,
  rules: SkillRulesSchema,
}).strict()
export type SkillContent = z.infer<typeof SkillContentSchema>

export const CreateSkillBodySchema = SkillContentSchema.extend({
  slug: SkillSlugSchema.optional(),
}).strict()
export type CreateSkillBody = z.infer<typeof CreateSkillBodySchema>

export const UpdateSkillBodySchema = z.object({
  name: SkillNameSchema.optional(),
  description: SkillDescriptionSchema.optional(),
  instructions: SkillInstructionsSchema.optional(),
  toolIds: SkillToolIdsSchema.optional(),
  rules: SkillRulesSchema.optional(),
}).strict().refine((body) => Object.keys(body).length > 0, 'Nothing to change')
export type UpdateSkillBody = z.infer<typeof UpdateSkillBodySchema>

/** The MIME types a reference file may carry: text the agent can read. */
export const SKILL_REFERENCE_MIME_TYPES = [
  'text/markdown', 'text/plain', 'text/csv', 'application/json', 'application/yaml',
] as const
export const SkillReferenceMimeTypeSchema = z.enum(SKILL_REFERENCE_MIME_TYPES)
export type SkillReferenceMimeType = z.infer<typeof SkillReferenceMimeTypeSchema>

/** A file name beside `SKILL.md`: one path segment, no traversal. */
export const SkillReferenceNameSchema = z.string().trim().min(1).max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._ -]*$/, 'A reference name is a plain file name')
  .refine((name) => name.toUpperCase() !== 'SKILL.MD', 'SKILL.md is the skill itself')

export const SkillReferenceBodySchema = z.string().refine(
  (value) => utf8ByteLength(value) <= SKILL_REFERENCE_MAX_BYTES,
  `A reference is limited to ${SKILL_REFERENCE_MAX_BYTES / 1024} KB`,
)

export const AddSkillReferenceBodySchema = z.object({
  name: SkillReferenceNameSchema,
  body: SkillReferenceBodySchema,
}).strict()
export type AddSkillReferenceBody = z.infer<typeof AddSkillReferenceBodySchema>

export const SkillReferenceRecordSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  mimeType: SkillReferenceMimeTypeSchema,
  bytes: z.number().int().nonnegative(),
  contentHash: z.string(),
  createdAt: z.string(),
}).strict()
export type SkillReferenceRecord = z.infer<typeof SkillReferenceRecordSchema>

export const SkillActorSchema = z.object({
  actorType: z.string(),
  actorId: z.string(),
}).strict()

/** What the directory answers: everything but the sealed artifact's bytes. */
export const SkillRecordSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  kind: SkillKindSchema,
  curatedSlug: z.string().nullable(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  toolIds: z.string().array(),
  rules: z.string().array(),
  revision: z.number().int().positive(),
  artifactHash: z.string(),
  createdBy: SkillActorSchema,
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  references: SkillReferenceRecordSchema.array(),
  /** How many agents in the reader's view have the skill on. */
  enabledAgentCount: z.number().int().nonnegative(),
  /** Whether the reader may edit, archive or add references. */
  viewerCanEdit: z.boolean(),
}).strict()
export type SkillRecord = z.infer<typeof SkillRecordSchema>

export const SkillListSourceSchema = z.enum(['all', 'curated', 'custom'])
export type SkillListSource = z.infer<typeof SkillListSourceSchema>

/** An agent that has the skill on, as the detail page names it. */
export const SkillFollowingAgentSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  agentKind: z.string(),
  systemManaged: z.boolean(),
  visibility: z.string(),
  enabledAt: z.string(),
}).strict()
export type SkillFollowingAgent = z.infer<typeof SkillFollowingAgentSchema>

/** One row of an agent's Access › Skills section: every directory skill, with its switch. */
export const AgentSkillRowSchema = z.object({
  skillId: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  kind: SkillKindSchema,
  enabled: z.boolean(),
  enabledAt: z.string().nullable(),
  enabledBy: SkillActorSchema.nullable(),
}).strict()
export type AgentSkillRow = z.infer<typeof AgentSkillRowSchema>

export const AgentSkillsViewSchema = z.object({
  agentId: z.string().uuid(),
  /** Whether the reader may flip these switches; false carries who may. */
  viewerCanSwitch: z.boolean(),
  /** Who may switch when the reader may not, as the Access tab words it; `nobody` for a Nessie-managed agent. */
  switchAuthority: z.enum(['editors', 'owners_and_admins', 'nobody']),
  skills: AgentSkillRowSchema.array(),
}).strict()
export type AgentSkillsView = z.infer<typeof AgentSkillsViewSchema>

export const SetAgentSkillBodySchema = z.object({
  enabled: z.boolean(),
}).strict()
export type SetAgentSkillBody = z.infer<typeof SetAgentSkillBodySchema>

/** One file of an import: a `SKILL.md` and whatever sat beside it. */
export const SkillImportFileSchema = z.object({
  name: z.string().trim().min(1).max(200),
  body: z.string(),
}).strict()
export type SkillImportFile = z.infer<typeof SkillImportFileSchema>

export const ImportSkillBodySchema = z.object({
  files: SkillImportFileSchema.array().min(1).max(64),
  /** The slug to use instead of the file's when the file's is taken. */
  slug: SkillSlugSchema.optional(),
}).strict()
export type ImportSkillBody = z.infer<typeof ImportSkillBodySchema>

/** Why a file beside `SKILL.md` was not imported, named in the result. */
export const SkillImportSkipReasonSchema = z.enum(['script', 'not_text', 'too_large', 'too_many', 'duplicate'])
export type SkillImportSkipReason = z.infer<typeof SkillImportSkipReasonSchema>

export const SkillImportSkippedFileSchema = z.object({
  name: z.string(),
  reason: SkillImportSkipReasonSchema,
}).strict()
export type SkillImportSkippedFile = z.infer<typeof SkillImportSkippedFileSchema>

export const SkillImportResultSchema = z.object({
  skill: SkillRecordSchema,
  /** `nessie.tools` entries that are not operation ids in this installation. */
  unknownToolIds: z.string().array(),
  skipped: SkillImportSkippedFileSchema.array(),
}).strict()
export type SkillImportResult = z.infer<typeof SkillImportResultSchema>
