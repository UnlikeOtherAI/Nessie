import { readPersonDisplayNames } from '@nessie/team-admin'
import type { CommsContact } from '@prisma/client'
import type { AuthorizedActionContext, CommsContactDetail, CommsContactMerge } from '@nessie/schemas'

import type { CommsConversationScope } from '../conversation-query.js'
import { contactStandings, loadVisibleContact } from './access.js'
import type { ContactServiceDeps } from './deps.js'
import { mergeCrmView } from './merge.js'
import { loadContactIdentities, loadContactLabels, loadContactSummaries } from './read.js'
import { loadVisibleSuggestions, suggestionViews } from './suggestion-rows.js'
import { evaluateSuggestionsForContact } from './suggestions.js'

/**
 * One contact (contact-identities/api.md §2): its summary, identities, open
 * suggestions and recent merges, with the caller's standing to act. Opening
 * it evaluates CRM evidence under the caller first, which also asks the judge
 * about names nobody has asked about yet. A merged contact answers with its
 * survivor, so an old link keeps working.
 */

const MAX_REDIRECT_HOPS = 10

/** Follow a merged contact to the contact it now lives in. */
export const contactSurvivor = async (
  deps: ContactServiceDeps,
  contact: CommsContact,
): Promise<CommsContact> => {
  let current = contact
  for (let hop = 0; hop < MAX_REDIRECT_HOPS && current.mergedIntoId; hop += 1) {
    const next = await deps.prisma.commsContact.findUnique({ where: { id: current.mergedIntoId } })
    if (!next) break
    current = next
  }
  return current
}

export const loadContactMerges = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  contactId: string,
): Promise<CommsContactMerge[]> => {
  const rows = await deps.prisma.commsContactMerge.findMany({
    where: { OR: [{ survivorId: contactId }, { mergedId: contactId }] },
    orderBy: [{ mergedAt: 'desc' }, { id: 'asc' }],
    take: 10,
  })
  const [labels, names] = await Promise.all([
    loadContactLabels(deps, actor, rows.map((row) => row.mergedId)),
    readPersonDisplayNames(deps.prisma, { organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId, identity: actor.actionContext.uoaIdentity,
      userIds: rows.map((row) => row.actorUserId),
    }),
  ])
  return rows.map((row) => ({
    id: row.id,
    survivorId: row.survivorId,
    mergedId: row.mergedId,
    mergedLabel: labels.get(row.mergedId) ?? '',
    actor: { userId: row.actorUserId, label: names.get(row.actorUserId) ?? '' },
    mergedAt: row.mergedAt.toISOString(),
    unmergedAt: row.unmergedAt?.toISOString() ?? null,
    crm: mergeCrmView(row),
  }))
}

export const loadContactDetail = async (
  deps: ContactServiceDeps,
  actor: AuthorizedActionContext,
  scope: CommsConversationScope,
  contactId: string,
): Promise<CommsContactDetail | null> => {
  const contact = await loadVisibleContact(deps.prisma, actor, contactId, scope.teamIds)
  if (!contact) return null
  if (contact.mergedIntoId) {
    const survivor = await contactSurvivor(deps, contact)
    // Checked against current access: the survivor answers only when visible.
    if (!await loadVisibleContact(deps.prisma, actor, survivor.id, scope.teamIds)) return null
    return { status: 'merged', survivorId: survivor.id }
  }
  await evaluateSuggestionsForContact(deps, actor, contact)
  const [summaries, standings, identities, suggestions, merges, languagePolicy] = await Promise.all([
    loadContactSummaries(deps, actor, [contact], scope),
    contactStandings(deps.prisma, actor, [contact.id]),
    loadContactIdentities(deps, actor, contact.id),
    loadVisibleSuggestions(deps, actor, { teamIds: [contact.teamId], status: 'open', contactId: contact.id }),
    loadContactMerges(deps, actor, contact.id),
    deps.prisma.commsContactLanguagePolicy.findUnique({ where: { contactId: contact.id } }),
  ])
  const summary = summaries.get(contact.id)
  if (!summary) return null
  return {
    status: 'ready',
    contact: {
      ...summary,
      revision: contact.revision,
      canAct: standings.get(contact.id)?.canAct ?? false,
      identities,
      suggestions: await suggestionViews(deps, actor, scope, suggestions),
      merges,
      languagePolicy: languagePolicy ? {
        languages: languagePolicy.languages,
        preferredLanguage: languagePolicy.preferredLanguage,
        handling: languagePolicy.handling === 'shared_language_required'
          ? 'shared_language_required' : 'translation_allowed',
        revision: languagePolicy.revision,
      } : {
        languages: [],
        preferredLanguage: null,
        handling: 'translation_allowed',
        revision: 1,
      },
    },
  }
}
