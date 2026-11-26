import { z } from 'zod'
import type { CommsCrmAuthority, Prisma } from '@prisma/client'
import type { AuthorizedActionContext, ClientProfileMapping, ClientProfileRole } from '@nessie/schemas'
import { withCustomerAuthorityLock } from '@nessie/team-admin'
import { canConfigureTeamCrm } from '../../deepcrm-readiness.js'
import { createCrmAuthorityAccess, readProfileMapping, type CrmProfileDeps } from './access.js'
import { auditCrmStructure } from './audit.js'
import { CrmRecordError, type CrmProviderMutation } from './provider.js'
import { CLIENT_PROFILE_MODEL_VERSION, CLIENT_PROFILE_OBJECTS } from './profile-definitions.js'
import { profileSnapshot } from './profile-proposal.js'

/**
 * Standard Clients record types (people, businesses, locations, affiliations,
 * addresses, financial observations and social profiles) are installed into a
 * team's DeepCRM automatically, as the team's own CRM administrator, the first
 * time that administrator uses Clients. Existing teams are repaired the same
 * way. It only adds: an existing mapping, a conflicting definition and any
 * object that may hold records are left exactly as they are.
 */
export const PROFILE_PROVISIONING_OUTCOMES = [
  'complete', 'partial', 'conflict', 'approval_required', 'refused', 'failed',
] as const
export type ProfileProvisioningOutcome = (typeof PROFILE_PROVISIONING_OUTCOMES)[number]

const Marker = z.object({
  automatic: z.object({
    version: z.number().int(),
    checkedAt: z.number(),
    outcome: z.enum(PROFILE_PROVISIONING_OUTCOMES),
  }),
})
/** A manual setup some administrator is still running owns the authority until it finishes or expires. */
const ManualSetup = z.object({ id: z.string(), state: z.string(), expires: z.number() })

/** How long a stopped attempt waits before the next administrator read tries again. */
const RETRY_AFTER_MS: Readonly<Record<ProfileProvisioningOutcome, number>> = {
  complete: 0,
  partial: 0,
  failed: 10 * 60_000,
  conflict: 6 * 60 * 60_000,
  approval_required: 6 * 60 * 60_000,
  refused: 6 * 60 * 60_000,
}
const DEFAULT_BUDGET_MS = 25_000
const PRESENTED_TYPES = ['hours', 'currency', 'location', 'decimal']

export const readProfileProvisioning = (authority: Pick<CommsCrmAuthority, 'profileSetup'>) => {
  const parsed = Marker.safeParse(authority.profileSetup)
  return parsed.success ? parsed.data.automatic : null
}

export const standardProfileMapped = (mapping: ClientProfileMapping | null): boolean =>
  CLIENT_PROFILE_OBJECTS.every((spec) => Boolean(mapping?.objects[spec.role]))

/** Whether an administrator's read should try to provision now; members never write schema. */
export const standardProfileNeedsProvisioning = (authority: CommsCrmAuthority, now: number): boolean => {
  if (authority.provider !== 'deepcrm') return false
  const marker = readProfileProvisioning(authority)
  const mapped = standardProfileMapped(readProfileMapping(authority))
  if (marker?.version === CLIENT_PROFILE_MODEL_VERSION) {
    if (marker.outcome === 'complete' && mapped) return false
    if (now - marker.checkedAt < RETRY_AFTER_MS[marker.outcome]) return false
  } else if (!marker && mapped) {
    // Every role is mapped by an administrator's own installation or mapping; a role added later is not.
    return false
  }
  const manual = ManualSetup.safeParse(authority.profileSetup)
  return !(manual.success && manual.data.state !== 'complete' && manual.data.expires > now)
}

export const createCrmProfileProvisioning = (deps: CrmProfileDeps & {
  now?: () => number
  budgetMs?: number
}) => {
  const access = createCrmAuthorityAccess(deps)
  const now = deps.now ?? Date.now
  const budget = deps.budgetMs ?? DEFAULT_BUDGET_MS

  const run = async (actor: AuthorizedActionContext, authority: CommsCrmAuthority) => {
    const started = now()
    const keyFor = (step: string) => `${authority.id}:auto${CLIENT_PROFILE_MODEL_VERSION}:${step}`
    const before = readProfileMapping(authority)
    const snapshotOf = async (mapping: ClientProfileMapping | null) => profileSnapshot({
      provider: await access.providerFor(actor, { ...authority, profileModel: mapping as Prisma.JsonValue }),
      providerKind: 'deepcrm',
      personKey: authority.objectType,
      mapping,
      authorityId: authority.id,
      authorityVersion: authority.updatedAt.toISOString(),
    })
    let mapping: ClientProfileMapping | null = before
    const created: string[] = []
    let stopped: ProfileProvisioningOutcome | null = null
    const settle = (result: CrmProviderMutation): boolean => {
      if (result.state === 'done') return true
      // A native confirmation or policy approval is a person's decision, never this read's.
      stopped = 'approval_required'
      return false
    }
    const outOfTime = () => {
      if (now() - started < budget) return false
      stopped = 'partial'
      return true
    }
    try {
      let snapshot = await snapshotOf(mapping)
      mapping = snapshot.mapping
      const provider = await access.providerFor(actor, authority)
      for (const step of snapshot.proposal.steps) {
        if (!step.key.startsWith('object:') || step.state !== 'create') continue
        if (outOfTime()) break
        const spec = CLIENT_PROFILE_OBJECTS.find((object) => `object:${object.role}` === step.key)!
        const result = await provider.defineObject({ key: spec.key, singular: spec.singular,
          plural: spec.plural, description: spec.description }, keyFor(step.key))
        if (!settle(result)) break
        if (result.state === 'done' && result.objectId) mapping.objects[spec.role] = result.objectId
        created.push(step.key)
      }
      if (!stopped) {
        // New objects already carry their `name` field; read them again before adding fields.
        snapshot = await snapshotOf(mapping)
        mapping = snapshot.mapping
        for (const step of snapshot.proposal.steps) {
          if (!step.key.startsWith('field:') || step.state !== 'create') continue
          if (outOfTime()) break
          const [, role, fieldKey] = step.key.split(':')
          const spec = CLIENT_PROFILE_OBJECTS.find((object) => object.role === role)!
          const field = spec.fields.find((item) => item.key === fieldKey)!
          const objectId = mapping.objects[spec.role]
          // A field on a conflicting object, or pointing at one, waits for an administrator's review.
          if (!objectId || field.targets?.some((target: ClientProfileRole) => !mapping!.objects[target])) continue
          const result = await provider.defineProfileField(objectId, field, mapping, keyFor(step.key))
          if (!settle(result)) break
          if (PRESENTED_TYPES.includes(field.type)) {
            mapping.presentations = [
              ...mapping.presentations.filter((item) => item.objectId !== objectId || item.fieldKey !== field.key),
              { objectId, fieldKey: field.key,
                type: field.type as ClientProfileMapping['presentations'][number]['type'],
                multiple: field.multiple, ...(field.type === 'hours' ? { model: 'opening_hours' as const } : {}) },
            ]
          }
          created.push(step.key)
        }
      }
      // Every outcome is read back from the live schema; nothing is assumed from a write's reply.
      const after = await snapshotOf(mapping)
      mapping = after.mapping
      const remaining = after.proposal.steps.filter((step) => step.state !== 'existing')
      return {
        mapping, created,
        outcome: stopped ?? (remaining.length === 0 ? 'complete'
          : remaining.some((step) => step.state === 'conflict') ? 'conflict' : 'failed'),
      }
    } catch (error) {
      // Whatever was added before the failure is rediscovered from the live schema next time.
      const refused = error instanceof CrmRecordError && [401, 403].includes(error.status)
      return { mapping, created, outcome: (refused ? 'refused' : 'failed') as ProfileProvisioningOutcome }
    }
  }

  /**
   * Provision the standard record types for `authority` when the caller may
   * configure its CRM and nothing else owns the setup. Returns the authority
   * as it now stands. A member, an agent's run, a HubSpot team and an attempt
   * that stopped recently are returned unchanged without a single CRM call.
   */
  const ensure = async (actor: AuthorizedActionContext, authority: CommsCrmAuthority) => {
    // Only a person acting directly, never an agent's run carrying them, adds schema here.
    if (actor.actor.actorType !== 'user' || actor.actionContext.agentId
      || !standardProfileNeedsProvisioning(authority, now())
      || !canConfigureTeamCrm(actor, authority.externalTeamId)
      || !actor.actionContext.uoaIdentity) return authority
    return withCustomerAuthorityLock(deps.prisma, {
      organizationId: authority.organizationId, teamId: authority.teamId,
    }, async (tx) => {
      const current = await tx.commsCrmAuthority.findUnique({ where: { id: authority.id } })
      if (!current) return authority
      // Another request may have finished, or a manual setup started, while this one waited.
      if (!standardProfileNeedsProvisioning(current, now())) return current
      const result = await run(actor, current)
      const previous = readProfileMapping(current)
      const changed = Boolean(result.mapping)
        && JSON.stringify(result.mapping) !== JSON.stringify(previous)
      const setup = current.profileSetup && typeof current.profileSetup === 'object'
        && !Array.isArray(current.profileSetup) ? current.profileSetup as Prisma.JsonObject : {}
      // A changed mapping is a new authority revision; a bare retry marker must not fence open drafts.
      const updatedAt = changed ? new Date(Math.max(now(), current.updatedAt.getTime() + 1)) : current.updatedAt
      const saved = await deps.prisma.commsCrmAuthority.update({
        where: { id: current.id },
        data: {
          ...(changed ? { profileModel: result.mapping as Prisma.InputJsonValue } : {}),
          profileSetup: { ...setup, automatic: {
            version: CLIENT_PROFILE_MODEL_VERSION, checkedAt: now(), outcome: result.outcome,
          } } as Prisma.InputJsonValue,
          updatedAt,
        },
      })
      if (result.created.length || changed)
        await auditCrmStructure(deps.prisma, actor, current, 'comms.crm.model_installed', {
          automatic: true,
          outcome: result.outcome,
          objectIds: Object.values(result.mapping?.objects ?? {}),
          completed: result.created.length,
        })
      return saved
    }, { timeout: 65000 })
  }
  return { ensure }
}
