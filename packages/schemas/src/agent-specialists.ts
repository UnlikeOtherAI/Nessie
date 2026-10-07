import { z } from 'zod'
import { GenericWorkerResultSchema } from './generic-workers.js'

/** One viewer-authorized projection shared by chat and the agent page. */
export const AgentSpecialistNodeSchema = z.object({
  agentId: z.string().uuid(),
  name: z.string(),
  role: z.string(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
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
