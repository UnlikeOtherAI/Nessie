import { z } from 'zod'
import { PaginationMetaSchema } from '@nessie/executor-protocol/api'
import { AgentTriggerRecordSchema, AgentTriggerActivityRecordSchema,
  AgentDoneTriggerRecordSchema } from './agent-trigger-records.js'
import { ClientsEmailTriggerSourceSchema } from './email-trigger-setup.js'
import { AgentSkillPolicyRecordSchema, PublishedSkillSummarySchema,
  PlatformSkillCategorySchema } from './agent-skills.js'

export const AgentSkillsTabSchema = z.object({ policy: AgentSkillPolicyRecordSchema,
  categories: PlatformSkillCategorySchema.array().optional(),
  catalogue: z.object({ data: PublishedSkillSummarySchema.array(), meta: PaginationMetaSchema }).optional() })
export const AgentTriggersTabSchema = z.object({ triggers: AgentTriggerRecordSchema.array(),
  activity: AgentTriggerActivityRecordSchema.array(), sources: ClientsEmailTriggerSourceSchema.array(),
  done: z.object({ data: AgentDoneTriggerRecordSchema.array(), meta: PaginationMetaSchema }) })
