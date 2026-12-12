import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { openSecret, sealSecret } from '@nessie/runtime'
import {
  ClientProfileMappingSchema,
  type AuthorizedActionContext,
  type CrmProfileSetupResult,
  type ClientProfileMapping,
  type ClientProfileRole,
} from '@nessie/schemas'
import type { CommsCrmAuthority, Prisma } from '@prisma/client'
import { canConfigureTeamCrm } from '../../deepcrm-readiness.js'
import {
  createCrmAuthorityAccess,
  readProfileMapping,
  type CrmProfileDeps,
  type CrmAuthorityScope,
} from './access.js'
import { CrmRecordError, type CrmProviderMutation } from './provider.js'
import { CLIENT_PROFILE_OBJECTS, openingHoursJsonSchemaMatches } from './profile-definitions.js'
import { profileSnapshot, unaffectedProfileFingerprint } from './profile-proposal.js'
import { createCrmProfileProvisioning } from './profile-provisioning.js'

const Pending = z.object({
  tool: z.string(),
  args: z.record(z.unknown()),
  requestState: z.string(),
})
import { auditCrmStructure } from './audit.js'

const Journal = z.object({
  version: z.literal(1),
  authorityId: z.string(),
  organizationId: z.string(),
  teamId: z.string(),
  id: z.string().uuid(),
  actorId: z.string(),
  subject: z.string(),
  expires: z.number(),
  authorityVersion: z.string(),
  fingerprint: z.string(),
  mapping: ClientProfileMappingSchema,
  createdRelations: z.array(z.string()).default([]),
  steps: z.array(z.string()),
  receipts: z.array(z.string()),
  state: z.enum(['running', 'confirmation', 'approval_required', 'reconcile_required', 'complete']),
  pendingStep: z.object({ key: z.string(), unaffectedFingerprint: z.string() }).optional(),
  continuation: z.string().optional(),
  message: z.string().optional(),
})
const purpose = 'comms.crm.profile-setup'
export const createCrmProfileSetupService = (deps: CrmProfileDeps) => {
  const access = createCrmAuthorityAccess(deps)
  const provisioning = createCrmProfileProvisioning(deps)
  const assertAdmin = (actor: AuthorizedActionContext, authority: CommsCrmAuthority) => {
    if (!canConfigureTeamCrm(actor, authority.externalTeamId))
      throw new CrmRecordError(403, 'CRM_SCHEMA_FORBIDDEN')
  }
  const snapshot = async (
    actor: AuthorizedActionContext,
    authority: CommsCrmAuthority,
    mapping = readProfileMapping(authority),
  ) =>
    profileSnapshot({
      provider: await access.providerFor(actor, {
        ...authority,
        profileModel: mapping as Prisma.JsonValue,
      }),
      providerKind: authority.provider,
      personKey: authority.objectType,
      mapping,
      authorityId: authority.id,
      authorityVersion: authority.updatedAt.toISOString(),
      ownedRelations: Journal.safeParse(authority.profileSetup).success
        ? Journal.parse(authority.profileSetup).createdRelations
        : [],
    })
  const result = (journal: z.infer<typeof Journal>): CrmProfileSetupResult => ({
    setupId: journal.id,
    state: journal.state,
    completed: journal.receipts.length,
    total: journal.steps.length,
    needsReview:
      journal.expires <= Date.now() || ['reconcile_required', 'approval_required'].includes(journal.state),
    step: journal.steps.find((key) => !journal.receipts.includes(key)) ?? null,
    message: journal.message,
  })
  const persist = async (
    actor: AuthorizedActionContext,
    authority: CommsCrmAuthority,
    journal: z.infer<typeof Journal>,
  ) => {
    const previous = Journal.safeParse(authority.profileSetup)
    const justCompleted =
      journal.state === 'complete' && (!previous.success || previous.data.state !== 'complete')
    const updatedAt = new Date(Math.max(Date.now(), authority.updatedAt.getTime() + 1))
    journal.authorityVersion = updatedAt.toISOString()
    authority.updatedAt = updatedAt
    authority.profileModel = journal.mapping as Prisma.JsonValue
    authority.profileSetup = journal as unknown as Prisma.JsonValue
    await deps.prisma.commsCrmAuthority.update({
      where: { id: authority.id },
      data: {
        profileModel: journal.mapping as Prisma.InputJsonValue,
        profileSetup: journal as Prisma.InputJsonValue,
        updatedAt,
      },
    })
    if (justCompleted)
      await auditCrmStructure(deps.prisma, actor, authority, 'comms.crm.model_installed', {
        setupId: journal.id,
        objectIds: Object.values(journal.mapping.objects),
        completed: journal.receipts.length,
      })
    return result(journal)
  }
  const verifyMapping = async (
    actor: AuthorizedActionContext,
    authority: CommsCrmAuthority,
    mapping: ClientProfileMapping,
  ) => {
    const provider = await access.providerFor(actor, {
      ...authority,
      profileModel: mapping as Prisma.JsonValue,
    })
    const catalog = await provider.catalog()
    const objectIds = Object.values(mapping.objects)
    if (
      new Set(objectIds).size !== objectIds.length ||
      objectIds.some((id) => !catalog.objects.some((object) => object.id === id))
    ) {
      throw new CrmRecordError(400, 'CRM_MAPPING_INVALID')
    }
    const owned = Journal.safeParse(authority.profileSetup)
    for (const [role, ids] of Object.entries(mapping.relations)) {
      const source = CLIENT_PROFILE_OBJECTS.find((object) =>
        object.fields.some((field) => field.relation === role),
      )
      const field = source?.fields.find((item) => item.relation === role)
      const sourceId = source ? mapping.objects[source.role] : undefined
      const targets = field?.targets?.map((target) => mapping.objects[target]) ?? []
      for (const id of ids) {
        const relation = catalog.relations.find((item) => item.id === id)
        const cardinality = field?.multiple ? 'many_to_many' : 'many_to_one'
        if (
          !relation ||
          !sourceId ||
          targets.some((target) => !target) ||
          relation.fromObjectId !== sourceId ||
          (relation.toObjectId === null ? targets.length < 2 : !targets.includes(relation.toObjectId)) ||
          (relation.cardinality !== cardinality &&
            !(
              authority.provider === 'hubspot' &&
              owned.success &&
              owned.data.createdRelations.includes(id) &&
              relation.cardinality === 'many_to_many'
            ))
        ) {
          throw new CrmRecordError(400, 'CRM_MAPPING_INVALID')
        }
      }
    }
    for (const presentation of mapping.presentations) {
      const schema = await (await provider.record(presentation.objectId)).schema()
      const field = schema.fields.find((item) => item.key === presentation.fieldKey)
      if (
        !field ||
        field.readOnly ||
        (authority.provider === 'deepcrm' &&
          presentation.type === 'hours' &&
          !openingHoursJsonSchemaMatches(field.config?.schema))
      ) {
        throw new CrmRecordError(400, 'CRM_MAPPING_INVALID')
      }
    }
    return catalog
  }
  return {
    /** An administrator's read first adds any standard record type the team's CRM still lacks. */
    async catalog(actor: AuthorizedActionContext, scope: CrmAuthorityScope) {
      await provisioning.ensure(actor, await access.authorityFor(actor, scope)).catch(() => undefined)
      return access.catalog(actor, scope)
    },
    async review(actor: AuthorizedActionContext, scope: CrmAuthorityScope, mapping?: ClientProfileMapping) {
      const authority = await access.authorityFor(actor, scope)
      assertAdmin(actor, authority)
      if (mapping) await verifyMapping(actor, authority, mapping)
      return (await snapshot(actor, authority, mapping)).proposal
    },
    async status(actor: AuthorizedActionContext, scope: CrmAuthorityScope) {
      const authority = await access.authorityFor(actor, scope)
      assertAdmin(actor, authority)
      const journal = Journal.safeParse(authority.profileSetup)
      if (
        !journal.success ||
        journal.data.actorId !== actor.actor.actorId ||
        journal.data.subject !== (actor.actionContext.uoaIdentity?.subject ?? '')
      )
        return null
      return result(journal.data)
    },
    async install(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      input: {
        authorityVersion: string
        schemaVersion: string
        proposalHash: string
        replaceSetupId?: string
        mapping?: ClientProfileMapping
      },
    ) {
      return access.locked(actor, scope, input.authorityVersion, async (authority) => {
        assertAdmin(actor, authority)
        const active = Journal.safeParse(authority.profileSetup)
        if (
          active.success &&
          active.data.state !== 'complete' &&
          active.data.expires > Date.now() &&
          (input.replaceSetupId !== active.data.id ||
            active.data.actorId !== actor.actor.actorId ||
            active.data.subject !== (actor.actionContext.uoaIdentity?.subject ?? ''))
        ) {
          throw new CrmRecordError(409, 'CRM_SETUP_ALREADY_RUNNING')
        }
        if (input.mapping) await verifyMapping(actor, authority, input.mapping)
        const current = await snapshot(actor, authority, input.mapping)
        if (
          current.proposal.proposalHash !== input.proposalHash ||
          current.catalog.schemaVersion !== input.schemaVersion
        ) {
          throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        }
        if (!current.proposal.supported) throw new CrmRecordError(409, 'CRM_MODEL_CONFLICT')
        const steps = current.proposal.steps.map((step) => step.key)
        const receipts = current.proposal.steps
          .filter((step) => step.state === 'existing')
          .map((step) => step.key)
        return persist(actor, authority, {
          version: 1,
          authorityId: authority.id,
          organizationId: actor.tenant.organizationId,
          teamId: scope.teamId,
          id: randomUUID(),
          actorId: actor.actor.actorId,
          subject: actor.actionContext.uoaIdentity?.subject ?? '',
          expires: Date.now() + 60 * 60_000,
          authorityVersion: input.authorityVersion,
          fingerprint: current.fingerprint,
          mapping: current.mapping,
          steps,
          receipts,
          createdRelations: active.success ? active.data.createdRelations : [],
          state: receipts.length === steps.length ? 'complete' : 'running',
        })
      })
    },
    async advance(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      input: {
        setupId: string
        acceptContinuation?: boolean
      },
    ) {
      const visible = await access.authorityFor(actor, scope)
      return access.locked(actor, scope, visible.updatedAt.toISOString(), async (authority) => {
        assertAdmin(actor, authority)
        const parsed = Journal.safeParse(authority.profileSetup)
        if (!parsed.success) throw new CrmRecordError(404, 'CRM_SETUP_NOT_FOUND')
        const journal = parsed.data
        if (
          journal.authorityId !== authority.id ||
          journal.organizationId !== actor.tenant.organizationId ||
          journal.teamId !== scope.teamId ||
          journal.id !== input.setupId ||
          journal.actorId !== actor.actor.actorId ||
          journal.subject !== (actor.actionContext.uoaIdentity?.subject ?? '') ||
          journal.expires <= Date.now()
        ) {
          throw new CrmRecordError(403, 'CRM_SETUP_INVALID')
        }
        access.assertRevision(authority, journal.authorityVersion)
        if (journal.state === 'complete') return result(journal)
        const before = await snapshot(actor, authority, journal.mapping)
        const key = journal.steps.find((step) => !journal.receipts.includes(step))
        if (!key) throw new CrmRecordError(409, 'CRM_SETUP_INVALID')
        if (before.fingerprint !== journal.fingerprint) {
          const pending = journal.pendingStep
          const observed = before.proposal.steps.find((step) => step.key === key)
          if (
            pending?.key === key &&
            observed?.state === 'existing' &&
            unaffectedProfileFingerprint(before, key) === pending.unaffectedFingerprint
          ) {
            journal.mapping = before.mapping
            journal.fingerprint = before.fingerprint
            journal.receipts.push(key)
            journal.state = journal.receipts.length === journal.steps.length ? 'complete' : 'running'
            delete journal.pendingStep
            delete journal.continuation
            delete journal.message
            return persist(actor, authority, journal)
          }
          throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        }
        if (['approval_required', 'reconcile_required'].includes(journal.state)) return result(journal)
        if (before.proposal.steps.find((step) => step.key === key)?.state === 'existing') {
          journal.receipts.push(key)
          journal.state = journal.receipts.length === journal.steps.length ? 'complete' : 'running'
          return persist(actor, authority, journal)
        }
        const [, role, fieldKey, stage, targetRole] = key.split(':')
        const spec = CLIENT_PROFILE_OBJECTS.find((object) => object.role === role)!
        const field = spec.fields.find((item) => item.key === fieldKey)
        const objectId = journal.mapping.objects[spec.role]
        const provider = await access.providerFor(actor, authority)
        let mutation: CrmProviderMutation
        journal.pendingStep = {
          key,
          unaffectedFingerprint: unaffectedProfileFingerprint(before, key),
        }
        // Persist presentation before writing so a lost response can still verify the typed field.
        if (
          field &&
          !stage &&
          objectId &&
          (['hours', 'currency', 'location', 'decimal'].includes(field.type) ||
            (authority.provider === 'hubspot' &&
              field.type !== 'reference' &&
              (field.multiple || ['email', 'phone', 'url'].includes(field.type))))
        ) {
          journal.mapping.presentations = journal.mapping.presentations.filter(
            (item) => item.objectId !== objectId || item.fieldKey !== field.key,
          )
          journal.mapping.presentations.push({
            objectId,
            fieldKey: field.key,
            type: field.type as ClientProfileMapping['presentations'][number]['type'],
            multiple: field.multiple,
            ...(field.type === 'hours' ? { model: 'opening_hours' as const } : {}),
          })
        }
        // Durable intent precedes every native metadata write, including each HubSpot association substep.
        await persist(actor, authority, journal)
        try {
          if (journal.state === 'confirmation') {
            if (!input.acceptContinuation) return result(journal)
            if (!provider.continue || !journal.continuation)
              throw new CrmRecordError(400, 'CRM_CONFIRMATION_INVALID')
            const pending = Pending.parse(
              JSON.parse(openSecret(deps.encryptionKeyRing, journal.continuation, purpose)),
            )
            mutation = await provider.continue(pending.tool, pending.args, {
              requestState: pending.requestState,
              inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
            })
          } else
            mutation = key.startsWith('object:')
              ? await provider.defineObject(
                  {
                    key: spec.key,
                    singular: spec.singular,
                    plural: spec.plural,
                    description: spec.description,
                  },
                  `${journal.id}:${key}`,
                )
              : await provider.defineProfileField(
                  objectId!,
                  field!,
                  journal.mapping,
                  `${journal.id}:${key}`,
                  stage
                    ? {
                        stage: stage as 'pair' | 'label' | 'limit',
                        targetRole: targetRole as ClientProfileRole,
                      }
                    : undefined,
                )
        } catch (error) {
          // Native idempotency or an exact live definition reconciles a late accepted write.
          // An association label without a returned ID remains unresolved; its label is not an identity.
          const after = await snapshot(actor, authority, journal.mapping)
          const step = after.proposal.steps.find((item) => item.key === key)
          if (
            step?.state !== 'existing' ||
            unaffectedProfileFingerprint(before, key) !== unaffectedProfileFingerprint(after, key)
          ) {
            journal.state = 'reconcile_required'
            await persist(actor, authority, journal)
            throw error
          }
          mutation = { state: 'done' }
        }
        if (mutation.state === 'confirmation') {
          journal.state = 'confirmation'
          journal.message = mutation.message
          journal.continuation = sealSecret(
            deps.encryptionKeyRing,
            JSON.stringify({
              tool: mutation.tool,
              args: mutation.args,
              requestState: mutation.requestState,
            }),
            purpose,
          )
          return persist(actor, authority, journal)
        }
        if (mutation.state === 'approval_required') {
          journal.state = 'approval_required'
          return persist(actor, authority, journal)
        }
        if (key.startsWith('object:') && mutation.objectId)
          journal.mapping.objects[spec.role] = mutation.objectId
        if (mutation.relationIds) journal.createdRelations.push(...mutation.relationIds)
        if (field?.relation && mutation.relationIds)
          journal.mapping.relations[field.relation] = [
            ...new Set([...(journal.mapping.relations[field.relation] ?? []), ...mutation.relationIds]),
          ]
        if (
          (field && ['hours', 'currency', 'location', 'decimal'].includes(field.type)) ||
          (field &&
            authority.provider === 'hubspot' &&
            field.type !== 'reference' &&
            (field.multiple || ['email', 'phone', 'url'].includes(field.type)))
        ) {
          journal.mapping.presentations = journal.mapping.presentations.filter(
            (item) => item.objectId !== objectId || item.fieldKey !== field!.key,
          )
          journal.mapping.presentations.push({
            objectId: objectId!,
            fieldKey: field!.key,
            type: field!.type as ClientProfileMapping['presentations'][number]['type'],
            multiple: field!.multiple,
            ...(field!.type === 'hours' ? { model: 'opening_hours' as const } : {}),
          })
        }
        await persist(actor, authority, journal)
        const after = await snapshot(actor, authority, journal.mapping)
        const step = after.proposal.steps.find((item) => item.key === key)
        if (
          step?.state !== 'existing' ||
          unaffectedProfileFingerprint(before, key) !== unaffectedProfileFingerprint(after, key)
        ) {
          journal.state = 'reconcile_required'
          return persist(actor, authority, journal)
        }
        journal.mapping = after.mapping
        journal.fingerprint = after.fingerprint
        journal.receipts.push(key)
        journal.state = journal.receipts.length === journal.steps.length ? 'complete' : 'running'
        delete journal.pendingStep
        delete journal.continuation
        delete journal.message
        return persist(actor, authority, journal)
      })
    },
    async mapping(
      actor: AuthorizedActionContext,
      scope: CrmAuthorityScope,
      input: {
        authorityVersion: string
        schemaVersion: string
        mapping: ClientProfileMapping
      },
    ) {
      return access.locked(actor, scope, input.authorityVersion, async (authority) => {
        assertAdmin(actor, authority)
        const catalog = await verifyMapping(actor, authority, input.mapping)
        if (catalog.schemaVersion !== input.schemaVersion) throw new CrmRecordError(409, 'CRM_SCHEMA_CHANGED')
        const checked = await snapshot(actor, authority, input.mapping)
        if (checked.proposal.steps.some((step) => step.state !== 'existing'))
          throw new CrmRecordError(409, 'CRM_MODEL_CONFLICT')
        await deps.prisma.commsCrmAuthority.update({
          where: { id: authority.id },
          data: {
            profileModel: input.mapping as Prisma.InputJsonValue,
            updatedAt: new Date(),
          },
        })
        await auditCrmStructure(deps.prisma, actor, authority, 'comms.crm.model_mapped', {
          objectIds: Object.values(input.mapping.objects),
        })
        return { state: 'done' as const }
      })
    },
  }
}
