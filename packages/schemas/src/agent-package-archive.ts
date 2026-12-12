import { z } from 'zod'

import { AGENT_AVATAR_PRESETS } from './agent-avatar-style.js'
import { AgentPackageMemberIdSchema } from './agent-package.js'
import { PackagePathSchema } from './document-package.js'

/*
 * What travels in an agent package's ZIP beside the package itself
 * (docs/standards/agent-templates.md → "As files and as a ZIP"): the files of
 * the skills its agents use, and each agent's pictures. Neither is part of
 * `AgentPackageSchema`: a skill belongs to the installation's skill library
 * and a picture to its file store, so both are read from there when a package
 * is written and put back there when one is read.
 */

/** The whole ZIP. Pictures are the only bytes; everything else is text. */
export const AGENT_PACKAGE_ZIP_MAX_BYTES = 64 * 1024 * 1024
export const AGENT_PACKAGE_PORTRAIT_MAX_BYTES = 5 * 1024 * 1024
export const AGENT_PACKAGE_MAX_SKILLS = 40
/** A skill's own limits (docs/standards/platform-skills.md). */
export const AGENT_PACKAGE_SKILL_MAX_DOCUMENTS = 200
export const AGENT_PACKAGE_SKILL_DOCUMENT_MAX_CHARS = 200_000

/** A house style a picture was drawn in, or `own`: the agent's picture as it was, in no house style. */
export const AGENT_PACKAGE_PORTRAIT_STYLES = [...AGENT_AVATAR_PRESETS, 'own'] as const
export const AgentPackagePortraitStyleSchema = z.enum(AGENT_PACKAGE_PORTRAIT_STYLES)
export type AgentPackagePortraitStyle = z.infer<typeof AgentPackagePortraitStyleSchema>

/** The picture types a package may hold, by file extension. */
export const AGENT_PACKAGE_PORTRAIT_TYPES = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
} as const
export type AgentPackagePortraitExtension = keyof typeof AGENT_PACKAGE_PORTRAIT_TYPES

/** One skill's files: what `skills/<slug>/` holds. Every document is Markdown. */
export const AgentPackageSkillSchema = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9-]{0,79}$/u, 'Use a skill\'s slug'),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(600),
  category: z.string().trim().min(1).max(120),
  documents: z.array(z.object({
    path: PackagePathSchema.refine((path) => path.endsWith('.md'), 'A skill\'s files are Markdown'),
    body: z.string().max(AGENT_PACKAGE_SKILL_DOCUMENT_MAX_CHARS),
  }).strict()).min(1).max(AGENT_PACKAGE_SKILL_MAX_DOCUMENTS),
}).strict().refine((skill) => skill.documents.some((document) => document.path === 'SKILL.md' && document.body.trim()),
  'A skill needs a SKILL.md that is not empty')
export type AgentPackageSkill = z.infer<typeof AgentPackageSkillSchema>

/** How a skill that came in a package stands in this installation's library. */
export const AGENT_PACKAGE_SKILL_STATES = [
  /** New here: added to the library as a draft that still needs its own check and publishing. */
  'added',
  /** Already here with the same files. */
  'same',
  /** Already here with other files. This installation's copy is kept. */
  'kept',
] as const
export const AgentPackageSkillStateSchema = z.enum(AGENT_PACKAGE_SKILL_STATES)

/** What an upload did besides replacing the working copy. Shown once, right after it. */
export const AgentPackageImportReportSchema = z.object({
  skills: z.array(z.object({
    slug: z.string(), name: z.string(), state: AgentPackageSkillStateSchema, skillId: z.string().uuid(),
  }).strict()),
  /** Pictures stored, by agent. */
  portraits: z.array(z.object({
    agentId: AgentPackageMemberIdSchema, styles: z.array(AgentPackagePortraitStyleSchema),
  }).strict()),
}).strict()
export type AgentPackageImportReport = z.infer<typeof AgentPackageImportReportSchema>

/** The pictures a template holds for one of its agents. */
export const AgentTemplatePortraitSchema = z.object({
  agentId: AgentPackageMemberIdSchema,
  style: AgentPackagePortraitStyleSchema,
  /** Where the picture is served to a superuser. */
  url: z.string(),
  backgroundColor: z.string().nullable(),
  /** `package`: it came in a package. `drawn`: Nessie drew it for the style. */
  origin: z.enum(['package', 'drawn']),
}).strict()
export type AgentTemplatePortrait = z.infer<typeof AgentTemplatePortraitSchema>

// --- Downloading a team's own agent ---------------------------------------------

/** Why something of the agent stayed behind when it was made into a package. */
export const AGENT_PACKAGE_EXPORT_LEFT_OUT = [
  /** A document learned from a private conversation. */
  'document_private_source',
  /** A file that is not text, which the safety check cannot read. */
  'document_not_text',
  'document_too_large',
  'document_too_many',
  /** Its picture could not be read, or is not a PNG, JPEG or WebP under 5 MiB. */
  'picture',
  /** A text names an id of this team's records, which means nothing anywhere else. */
  'id_mentioned',
  /** A sub-agent this person may not change, or that cannot be copied; unnamed when they cannot open it. */
  'sub_agent',
  /** Sub-agents more than two levels below the agent. */
  'too_deep',
  /** More agents than a package holds. */
  'too_many',
] as const
export const AgentPackageExportLeftOutSchema = z.object({
  kind: z.enum(AGENT_PACKAGE_EXPORT_LEFT_OUT),
  /** The agent it belongs to; null when it is about the team. */
  agent: z.string().nullable(),
  /** The document, text or sub-agent it is about; null when there is nothing to name. */
  name: z.string().nullable(),
}).strict()
export type AgentPackageExportLeftOut = z.infer<typeof AgentPackageExportLeftOutSchema>

/** `GET /api/v1/agents/:agentId/package/summary`: what a download would hold, and what would stay behind. */
export const AgentPackageExportSummarySchema = z.object({
  key: z.string(),
  fileName: z.string(),
  agents: z.array(z.object({
    id: AgentPackageMemberIdSchema,
    name: z.string(),
    lead: z.boolean(),
    documents: z.number().int().nonnegative(),
    checklists: z.number().int().nonnegative(),
    /** Schedules and other triggers, described in `IMPORT.md`. */
    schedules: z.number().int().nonnegative(),
    picture: z.boolean(),
  }).strict()),
  /** The names of the skills whose files go with it. */
  skills: z.array(z.string()),
  leftOut: z.array(AgentPackageExportLeftOutSchema),
}).strict()
export type AgentPackageExportSummary = z.infer<typeof AgentPackageExportSummarySchema>
