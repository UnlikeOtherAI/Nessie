import { z } from 'zod'
import { AgentCardSummaryBlockSchema } from './agent-card.js'

/** A product reference is data, never a grant to read or mutate the referenced record. */
export const SiteAgentHostResourceReferenceSchema = z.object({
  type:z.literal('host_resource'),schemaVersion:z.literal(1),
  resource:z.object({type:z.string().min(1).max(64).regex(/^[a-z][a-z0-9_.-]*$/),
    id:z.string().min(1).max(128).regex(/^[A-Za-z0-9_.:-]+$/)}).strict(),
}).strict()
export const SiteAgentHostResourcePresenterSchema = z.object({
  revision:z.string().min(1).max(128),blocks:z.array(AgentCardSummaryBlockSchema).min(1).max(12),
  action:z.object({type:z.literal('open_resource'),label:z.string().min(1).max(80)}).strict().optional(),
}).strict()
