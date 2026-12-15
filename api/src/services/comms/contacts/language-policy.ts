import {
  CommsContactLanguagePolicySchema,
  type AuthorizedActionContext,
  type UpdateCommsContactLanguagePolicy,
} from '@nessie/schemas'
import type { CommsContactLanguagePolicy, PrismaClient } from '@prisma/client'

import type { RouteDeps } from '../../../routes/types.js'
import { emitAuditEvent } from '../../audit.js'
import { contactStandings, loadVisibleContact } from './access.js'
import { contactForbidden, ContactActionError } from './errors.js'
import { publishContactChange } from './realtime.js'

const contactLanguagePolicyView = (policy: CommsContactLanguagePolicy | null) =>
  CommsContactLanguagePolicySchema.parse({
    languages: policy?.languages ?? [],
    preferredLanguage: policy?.preferredLanguage ?? null,
    handling: policy?.handling === 'shared_language_required' ? 'shared_language_required' : 'translation_allowed',
    revision: policy?.revision ?? 1,
  })

export const loadContactLanguagePolicy = async (prisma: PrismaClient, contactId: string) =>
  contactLanguagePolicyView(await prisma.commsContactLanguagePolicy.findUnique({ where: { contactId } }))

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
  const current = await prisma.commsContactLanguagePolicy.findUnique({ where: { contactId } })
  if ((current?.revision ?? 1) !== body.revision) {
    throw new ContactActionError(409, 'CONTACT_LANGUAGE_POLICY_CHANGED',
      'The client language settings changed; reload them.')
  }
  const data = {
    languages: body.languages,
    preferredLanguage: body.preferredLanguage,
    handling: body.handling,
    updatedByUserId: actor.actor.actorId,
  }
  const changed = current
    ? await prisma.commsContactLanguagePolicy.updateMany({
      where: { contactId, revision: body.revision },
      data: { ...data, revision: { increment: 1 } },
    })
    : await prisma.commsContactLanguagePolicy.createMany({
      data: [{ ...data, contactId, revision: 2 }],
      skipDuplicates: true,
    })
  if (changed.count !== 1) throw new ContactActionError(409, 'CONTACT_LANGUAGE_POLICY_CHANGED',
    'The client language settings changed; review them before saving.')
  const policy = await prisma.commsContactLanguagePolicy.findUniqueOrThrow({ where: { contactId } })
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
