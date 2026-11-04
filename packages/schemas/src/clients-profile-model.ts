import { z } from 'zod'
import { CrmOptionStyleSchema } from './crm-option-style.js'

export const ClientProfileRoleSchema = z.enum([
  'person',
  'business',
  'location',
  'affiliation',
  'address',
  'financial_observation',
  'social',
])
export const ClientRelationRoleSchema = z.enum([
  'legal_parent',
  'physical_parent',
  'owned_by',
  'operated_by',
  'affiliation_person',
  'affiliation_business',
  'affiliation_location',
  'address_entity',
  'observation_entity',
  'social_entity',
  'current_turnover',
])
export const CrmCapabilitySchema = z.object({
  state: z.enum(['ready', 'unconfigured', 'unauthorized', 'unavailable', 'unsupported']),
  code: z.string().optional(),
})
export const CrmObjectIdentitySchema = z.object({
  id: z.string().min(1).max(200),
  key: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  nameField: z.string().nullable(),
})
export const CrmRelationIdentitySchema = z.object({
  id: z.string().min(1).max(200),
  key: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  inverseLabel: z.string().optional(),
  fromObjectId: z.string().nullable(),
  toObjectId: z.string().nullable(),
  cardinality: z.enum(['one_to_one', 'one_to_many', 'many_to_one', 'many_to_many']),
})
/** These are role references and presentation choices, never copies of CRM definitions or records. */
export const ClientProfileMappingSchema = z
  .object({
    version: z.literal(1),
    objects: z.record(ClientProfileRoleSchema, z.string().min(1).max(200)),
    relations: z.record(ClientRelationRoleSchema, z.array(z.string().min(1).max(200)).min(1).max(20)),
    optionStyles: z.array(CrmOptionStyleSchema.extend({
      objectId: z.string(), objectType: z.string(), fieldKey: z.string(), optionKey: z.string(),
    })).max(1000).optional(),
    presentations: z
      .array(
        z.object({
          objectId: z.string(),
          fieldKey: z.string(),
          type: z.enum([
            'hours',
            'decimal',
            'json',
            'location',
            'currency',
            'personal_name',
            'email',
            'phone',
            'url',
            'text',
            'textarea',
          ]),
          multiple: z.boolean().optional(),
          model: z.enum(['opening_hours', 'address', 'money']).optional(),
        }),
      )
      .max(200)
      .default([]),
  })
  .strict()
export const CrmCatalogSchema = z.object({
  teamId: z.string(),
  provider: z.enum(['deepcrm', 'hubspot']),
  authorityId: z.string(),
  authorityVersion: z.string(),
  schemaVersion: z.string(),
  canConfigure: z.boolean(),
  objects: z.array(CrmObjectIdentitySchema),
  relations: z.array(CrmRelationIdentitySchema),
  capabilities: z.object({
    records: CrmCapabilitySchema,
    objectDefinition: CrmCapabilitySchema,
    associationMetadata: CrmCapabilitySchema,
    associationWrite: CrmCapabilitySchema,
  }),
  mapping: ClientProfileMappingSchema.nullable(),
})
export const CrmRelatedRecordSchema = z.object({
  relationId: z.string(),
  linkId: z.string(),
  direction: z.enum(['from', 'to']),
  objectId: z.string(),
  recordId: z.string(),
  displayName: z.string(),
  history: z.boolean(),
})
export const CrmRelationsPageSchema = z.object({
  records: z.array(CrmRelatedRecordSchema),
  nextCursor: z.string().nullable(),
})
export const CrmRelationWriteSchema = z
  .object({
    authorityVersion: z.string(),
    schemaVersion: z.string(),
    relationId: z.string(),
    targetObjectId: z.string(),
    targetRecordId: z.string().min(1).max(200),
    operation: z.enum(['link', 'unlink', 'replace_parent', 'replace_reference']),
    direction: z.enum(['from', 'to']),
    displacedRecordId: z.string().min(1).max(200).optional(),
    confirmed: z.literal(true),
  })
  .strict()
export const CrmObjectDefinitionSchema = z
  .object({
    key: z
      .string()
      .min(2)
      .max(63)
      .regex(/^[a-z][a-z0-9_]*$/),
    singular: z.string().trim().min(1).max(80),
    plural: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(500),
  })
  .strict()
export const CrmProfileSetupStepSchema = z.object({
  key: z.string(),
  label: z.string(),
  state: z.enum(['existing', 'create', 'conflict', 'done']),
  compatibilityHash: z.string(),
})
export const CrmProfileProposalSchema = z.object({
  authorityId: z.string(),
  authorityVersion: z.string(),
  schemaVersion: z.string(),
  proposalHash: z.string(),
  steps: z.array(CrmProfileSetupStepSchema),
  supported: z.boolean(),
})
export type ClientProfileRole = z.infer<typeof ClientProfileRoleSchema>
export type ClientRelationRole = z.infer<typeof ClientRelationRoleSchema>
export type ClientProfileMapping = z.infer<typeof ClientProfileMappingSchema>
export type CrmCatalog = z.infer<typeof CrmCatalogSchema>
export type CrmObjectIdentity = z.infer<typeof CrmObjectIdentitySchema>
export type CrmRelationIdentity = z.infer<typeof CrmRelationIdentitySchema>
export type CrmRelationWrite = z.infer<typeof CrmRelationWriteSchema>
export type CrmObjectDefinition = z.infer<typeof CrmObjectDefinitionSchema>
export type CrmRelatedRecord = z.infer<typeof CrmRelatedRecordSchema>
export type CrmProfileProposal = z.infer<typeof CrmProfileProposalSchema>
