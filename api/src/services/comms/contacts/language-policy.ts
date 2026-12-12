import {
  CommsContactLanguagePolicySchema,
  type AuthorizedActionContext,
  type UpdateCommsContactLanguagePolicy,
} from '@nessie/schemas'
import type { Prisma, PrismaClient } from '@prisma/client'

import type { RouteDeps } from '../../../routes/types.js'
import { emitAuditEvent } from '../../audit.js'
import { contactStandings, loadVisibleContact } from './access.js'
import { contactForbidden, ContactActionError } from './errors.js'
import { publishContactChange } from './realtime.js'

export type StoredContactLanguagePolicy = {
  languages: string[]
  preferredLanguage: string | null
  handling: 'translation_allowed' | 'shared_language_required'
  revision: number
  updatedByUserId: string | null
}

export const parseContactLanguagePolicy = (value: unknown): StoredContactLanguagePolicy | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  return {
    languages: Array.isArray(r.languages) ? r.languages.filter((x): x is string => typeof x === 'string') : [],
    preferredLanguage: typeof r.preferredLanguage === 'string' ? r.preferredLanguage : null,
    handling: r.handling === 'shared_language_required' ? 'shared_language_required' : 'translation_allowed',
    revision: typeof r.revision === 'number' ? r.revision : 1,
    updatedByUserId: typeof r.updatedByUserId === 'string' ? r.updatedByUserId : null,
  }
}

export const contactLanguagePolicyView = (policy: StoredContactLanguagePolicy | null) =>
  CommsContactLanguagePolicySchema.parse({
    languages: policy?.languages ?? [],
    preferredLanguage: policy?.preferredLanguage ?? null,
    handling: policy?.handling === 'shared_language_required' ? 'shared_language_required' : 'translation_allowed',
    revision: policy?.revision ?? 1,
  })

export const loadContactLanguagePolicy = async (prisma: PrismaClient, contactId: string) => {
  const row = await prisma.commsContact.findUnique({ where: { id: contactId }, select: { languagePolicy: true } })
  return contactLanguagePolicyView(parseContactLanguagePolicy(row?.languagePolicy))
}

const visibleContact = async (prisma: PrismaClient, actor: AuthorizedActionContext, contactId: string) => {
  const contact = await loadVisibleContact(prisma, actor, contactId)
  if (!contact) throw new ContactActionError(404, 'NOT_FOUND', 'Contact not found.')
  return contact
}

export const readContactLanguagePolicy = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, contactId: string,
) => {
  const contact = await visibleContact(prisma, actor, contactId)
  if (contact.mergedIntoId) {
    throw new ContactActionError(409, 'CONTACT_MERGED', 'Open the current contact to read its language policy.')
  }
  return loadContactLanguagePolicy(prisma, contactId)
}

export const updateContactLanguagePolicy = async (
  deps: Pick<RouteDeps, 'prisma' | 'realtimeHub'>,
  logger: { warn: (bindings: unknown, message: string) => void },
  actor: AuthorizedActionContext,
  contactId: string,
  body: UpdateCommsContactLanguagePolicy,
) => {
  const { prisma } = deps
  const contact = await visibleContact(prisma, actor, contactId)
  const standing = (await contactStandings(prisma, actor, [contact.id])).get(contact.id)!
  if (!standing.canAct) throw contactForbidden(standing)
  const policy = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM comms_contacts WHERE id = ${contactId}::uuid FOR UPDATE`
    const row = await tx.commsContact.findUniqueOrThrow({ where: { id: contactId }, select: { languagePolicy: true } })
    const current = parseContactLanguagePolicy(row.languagePolicy)
    if ((current?.revision ?? 1) !== body.revision) {
      throw new ContactActionError(409, 'CONTACT_LANGUAGE_POLICY_CHANGED',
        'The client language settings changed; reload them.')
    }
    const next: StoredContactLanguagePolicy = {
      languages: body.languages,
      preferredLanguage: body.preferredLanguage,
      handling: body.handling,
      revision: (current?.revision ?? 1) + 1,
      updatedByUserId: actor.actor.actorId,
    }
    await tx.commsContact.update({
      where: { id: contactId },
      data: { languagePolicy: next as unknown as Prisma.InputJsonValue },
    })
    return next
  })
  await emitAuditEvent(prisma, {
    actorContext: actor,
    action: 'comms.translation.contact_policy_updated',
    resourceType: 'comms_contact_language_policy',
    resourceId: contact.id,
    outcome: 'success',
    metadata: {
      languages: policy.languages,
      preferredLanguage: policy.preferredLanguage,
      handling: policy.handling,
    },
  })
  try { await publishContactChange(deps.realtimeHub, contact.organizationId, contact.teamId) }
  catch (error) { logger.warn({ error }, 'Contact language update broadcast failed') }
  return contactLanguagePolicyView(policy)
}
