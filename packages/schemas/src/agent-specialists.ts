import { z } from 'zod'
import { AgentPackageKeySchema } from './agent-package-key.js'
import { GenericWorkerResultSchema } from './generic-workers.js'
import { AgentModelTierSchema } from './model-tier-plan.js'

/** One viewer-authorized projection shared by chat and the agent page. */
export const AgentSpecialistNodeSchema = z.object({
  agentId: z.string().uuid(),
  name: z.string(),
  role: z.string(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  /** The level of an agent on the organisation's models; absent on a person's own model. */
  modelTier: AgentModelTierSchema.optional(),
  status: z.string(),
  canEdit: z.boolean(),
  temporary: z.boolean().optional(),
  runId: z.string().uuid().optional(),
}).strict()
export type AgentSpecialistNode = z.infer<typeof AgentSpecialistNodeSchema>

export const AgentSpecialistEdgeSchema = z.object({
  id: z.string().uuid(),
  coordinatorAgentId: z.string().uuid(),
  specialistAgentId: z.string().uuid(),
  purpose: z.string(),
  enabled: z.boolean(),
  canEdit: z.boolean(),
  canRemove: z.boolean(),
  temporary: z.boolean().optional(),
}).strict()
export type AgentSpecialistEdge = z.infer<typeof AgentSpecialistEdgeSchema>

export const AgentSpecialistGraphSchema = z.object({
  rootAgentId: z.string().uuid(),
  revision: z.string().uuid(),
  nodes: z.array(AgentSpecialistNodeSchema).max(80),
  edges: z.array(AgentSpecialistEdgeSchema).max(160),
  canEdit: z.boolean(),
  truncated: z.boolean(),
  rootRunId: z.string().uuid().optional(),
  assignments: z.array(z.object({
    invocationId: z.string().uuid(),
    agentId: z.string().uuid(),
    coordinatorAgentId: z.string().uuid(),
    runId: z.string().uuid().nullable(),
    status: z.string(),
    worker: z.object({
      executionIdentity: z.enum(['temporary_agent', 'same_principal']), task: z.string(),
      resultState: GenericWorkerResultSchema.shape.state.nullable(),
    }).strict().optional(),
  }).strict()).default([]),
  jobs: z.array(z.object({
    rootRunId: z.string().uuid(),
    createdAt: z.string().datetime(),
    status: z.string(),
  }).strict()),
}).strict()
export type AgentSpecialistGraph = z.infer<typeof AgentSpecialistGraphSchema>

export const AgentSpecialistCandidatesSchema = z.object({
  agents: z.array(AgentSpecialistNodeSchema),
}).strict()
export const UpsertAgentSpecialistBodySchema = z.object({
  purpose: z.string().trim().min(1).max(1000),
  enabled: z.boolean(),
}).strict()
export type UpsertAgentSpecialistBody = z.infer<typeof UpsertAgentSpecialistBodySchema>

/**
 * The ready-made sub-agents an agent can be given
 * (docs/standards/specialist-teams.md → "Ready-made sub-agents"). These are
 * the ones that ship with Nessie, whose definitions are in
 * `@nessie/team-admin`; a test holds the two lists equal. A platform superuser
 * can publish more (docs/standards/agent-templates.md), so a key on the wire
 * is any package key.
 */
export const SUB_AGENT_TEMPLATE_KEYS = ['researcher'] as const
export const SubAgentTemplateKeySchema = AgentPackageKeySchema
export type SubAgentTemplateKey = z.infer<typeof SubAgentTemplateKeySchema>

/** One ready-made sub-agent as this reader may add it to this agent. */
export const SubAgentTemplateSummarySchema = z.object({
  key: SubAgentTemplateKeySchema,
  /** The sub-agent this agent already has from the template, when the reader can open it. */
  addedAgentId: z.string().uuid().nullable(),
  /** Its lead and every agent that comes with it. */
  agentCount: z.number().int().positive(),
  /** The app's own translated name and description still describe it. */
  appCopy: z.boolean(),
  name: z.string(),
  summary: z.string(),
}).strict()
export type SubAgentTemplateSummary = z.infer<typeof SubAgentTemplateSummarySchema>

export const SubAgentTemplatesSchema = z.object({
  /** Whether this reader may add one: an editor of the agent who may create agents in its team. */
  canAdd: z.boolean(),
  templates: z.array(SubAgentTemplateSummarySchema),
}).strict()
export type SubAgentTemplates = z.infer<typeof SubAgentTemplatesSchema>

export const AddSubAgentTemplateBodySchema = z.object({
  /** What the agent hands to it; the template's own wording when omitted. */
  purpose: z.string().trim().min(1).max(1000).optional(),
}).strict()
export type AddSubAgentTemplateBody = z.infer<typeof AddSubAgentTemplateBodySchema>

/** A sub-agent an agent makes for itself for a job no template covers. */
export const AddCustomSubAgentBodySchema = z.object({
  name: z.string().trim().min(1).max(80),
  /** Its job in a few words, shown beside its name. */
  role: z.string().trim().min(1).max(200),
  /** Its `AGENTS.md`. */
  instructions: z.string().trim().min(1).max(20_000),
  purpose: z.string().trim().min(1).max(1000),
}).strict()
export type AddCustomSubAgentBody = z.infer<typeof AddCustomSubAgentBodySchema>

export const SubAgentTemplateAddedSchema = z.object({
  agentId: z.string().uuid(),
  name: z.string(),
  /** False when the agent already had this sub-agent and it was only switched back on. */
  created: z.boolean(),
  graph: AgentSpecialistGraphSchema,
}).strict()
export type SubAgentTemplateAdded = z.infer<typeof SubAgentTemplateAddedSchema>
