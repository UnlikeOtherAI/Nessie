import { z } from 'zod'

import { AgentPackageKeySchema } from './agent-package-key.js'
import { AgentPackageImportReportSchema, AgentTemplatePortraitSchema } from './agent-package-archive.js'
import { AgentPackagePlacementSchema, AgentPackageSchema } from './agent-package.js'
import { CatalogContentReviewSchema } from './catalog-content-review.js'
import { TeamInterfaceSchema } from './team-interface.js'

// --- The superuser's catalogue (Admin › Super users › Agent templates) -----

/**
 * Where a template's definition lives: `built_in` ships with Nessie and has
 * never been changed here; `changed` is a built-in a superuser has edited;
 * `added` exists only here.
 */
export const AGENT_TEMPLATE_ORIGINS = ['built_in', 'changed', 'added'] as const
export const AgentTemplateOriginSchema = z.enum(AGENT_TEMPLATE_ORIGINS)
export type AgentTemplateOrigin = z.infer<typeof AgentTemplateOriginSchema>

/**
 * What teams are offered right now: `shipped` is the definition in Nessie's
 * code, `published` a version published here, `none` nothing yet.
 */
export const AGENT_TEMPLATE_LIVE = ['shipped', 'published', 'none'] as const
export const AgentTemplateLiveSchema = z.enum(AGENT_TEMPLATE_LIVE)

export const AgentTemplateSummarySchema = z.object({
  key: AgentPackageKeySchema,
  name: z.string(),
  summary: z.string(),
  placement: AgentPackagePlacementSchema,
  interface: TeamInterfaceSchema,
  agentCount: z.number().int().positive(),
  origin: AgentTemplateOriginSchema,
  live: AgentTemplateLiveSchema,
  /** The working copy differs from what teams are offered. */
  hasUnpublishedChanges: z.boolean(),
  updatedAt: z.string().nullable(),
}).strict()
export type AgentTemplateSummary = z.infer<typeof AgentTemplateSummarySchema>

export const AgentTemplatesResponseSchema = z.object({
  templates: z.array(AgentTemplateSummarySchema),
}).strict()
export type AgentTemplatesResponse = z.infer<typeof AgentTemplatesResponseSchema>

/** A skill a package names, and whether a hire could read it today. */
export const AgentTemplateSkillSchema = z.object({
  slug: z.string(),
  /** An agent reads it at every start, so nobody can hire the template until it is published. */
  required: z.boolean(),
  published: z.boolean(),
  /** Null when this installation has no such skill. */
  skillId: z.string().uuid().nullable(),
}).strict()

export const AgentTemplateDetailSchema = z.object({
  key: AgentPackageKeySchema,
  origin: AgentTemplateOriginSchema,
  live: AgentTemplateLiveSchema,
  /** The working copy: what Save writes and Publish makes live. */
  draft: AgentPackageSchema,
  /** 0 while nothing is stored here; a save names the revision it read. */
  revision: z.number().int().nonnegative(),
  /** What teams are offered now; null when nothing is. */
  livePackage: AgentPackageSchema.nullable(),
  publishedNumber: z.number().int().positive().nullable(),
  publishedAt: z.string().nullable(),
  hasUnpublishedChanges: z.boolean(),
  /** The safety check of exactly this working copy; null when none was asked for. */
  check: CatalogContentReviewSchema.nullable(),
  skills: z.array(AgentTemplateSkillSchema),
  /** The pictures the template holds for its agents, by agent and style. */
  portraits: z.array(AgentTemplatePortraitSchema),
  /** Whether a definition ships with Nessie to go back to. */
  hasBuiltIn: z.boolean(),
  updatedAt: z.string().nullable(),
}).strict()
export type AgentTemplateDetail = z.infer<typeof AgentTemplateDetailSchema>

/** `POST /api/v1/agents/agent-templates/import`: the template the upload became, and what else the upload did. */
export const AgentTemplateImportResponseSchema = z.object({
  template: AgentTemplateDetailSchema,
  report: AgentPackageImportReportSchema,
}).strict()
export type AgentTemplateImportResponse = z.infer<typeof AgentTemplateImportResponseSchema>

export const SaveAgentTemplateBodySchema = z.object({
  /** The revision this edit was made from; 0 for a template not stored here yet. */
  revision: z.number().int().nonnegative(),
  package: AgentPackageSchema,
}).strict()
export type SaveAgentTemplateBody = z.infer<typeof SaveAgentTemplateBodySchema>

export const AgentTemplateRevisionBodySchema = z.object({
  revision: z.number().int().positive(),
}).strict()
