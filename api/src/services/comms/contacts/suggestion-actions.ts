import type { CommsContactSuggestion as SuggestionRow, Prisma } from '@prisma/client'
import type { AuthorizedActionContext, CommsContactSuggestionListResponse } from '@nessie/schemas'

import { visibleCommsTeamIds } from '../access.js'
import { resolveCommsConversationScope, type CommsConversationScope } from '../conversation-query.js'
import { combinedStanding } from './access.js'
import type { ContactServiceDeps } from './deps.js'
import { contactForbidden, suggestionNotFound } from './errors.js'
import { loadVisibleSuggestions, suggestionContactIds, suggestionViews } from './suggestion-rows.js'

export const listContactSuggestions = async (deps: ContactServiceDeps, actor: AuthorizedActionContext,
  scope: CommsConversationScope, query: { teamId?: string; status: 'open' | 'dismissed'; page: number; limit: number },
): Promise<CommsContactSuggestionListResponse> => {
  const { limit } = query
  const visible = await loadVisibleSuggestions(deps, actor, {
    teamIds: query.teamId ? [query.teamId] : scope.teamIds, status: query.status,
  })
  const pageCount = Math.max(1, Math.ceil(visible.length / limit))
  const page = Math.min(query.page, pageCount)
  const rows = await suggestionViews(deps, actor, scope, visible.slice((page - 1) * limit, page * limit))
  return { rows, page, pageCount, total: visible.length }
}

/**
 * Dismiss or reopen a claim: a person's answer, recorded on every contact it
 * names. A dismissed row stays dismissed until someone reopens it here; no
 * evaluation ever reopens it.
 */
const resolveSuggestion = async (
  tx: Prisma.TransactionClient,
  input: { row: SuggestionRow; actorUserId: string; to: 'dismissed' | 'open' },
): Promise<boolean> => {
  const from = input.to === 'dismissed' ? 'open' : 'dismissed'
  const changed = await tx.commsContactSuggestion.updateMany({
    where: { id: input.row.id, status: from },
    data: input.to === 'dismissed'
      ? { status: 'dismissed', resolution: 'dismissed', resolvedAt: new Date(), resolvedByUserId: input.actorUserId }
      : { status: 'open', resolution: null, resolvedAt: null, resolvedByUserId: null },
  })
  if (changed.count !== 1) return false
  for (const contactId of suggestionContactIds(input.row)) {
    await tx.commsActivity.create({ data: {
      organizationId: input.row.organizationId,
      contactId,
      actorUserId: input.actorUserId,
      kind: input.to === 'dismissed' ? 'suggestion_dismissed' : 'suggestion_reopened',
      detail: { suggestionId: input.row.id, kind: input.row.kind },
    } })
  }
  return true
}

export const changeContactSuggestion = async (deps: ContactServiceDeps, actor: AuthorizedActionContext,
  id: string, to: 'dismissed' | 'open', publishChange: (organizationId: string, teamId: string) => Promise<void>,
) => {
  const { prisma } = deps
  const teamIds = await visibleCommsTeamIds(prisma, actor)
  const from = to === 'dismissed' ? 'open' : 'dismissed'
  const row = teamIds.length === 0 ? null : await prisma.commsContactSuggestion.findFirst({
    where: { id, organizationId: actor.tenant.organizationId, teamId: { in: teamIds }, status: from },
  })
  // A link claim the caller cannot read is withheld here as in the list.
  const shown = row && (await loadVisibleSuggestions(deps, actor, {
    teamIds: [row.teamId], status: from, contactId: row.contactId,
  })).find(visible => visible.row.id === row.id)
  if (!row || !shown) throw suggestionNotFound()
  const standing = await combinedStanding(prisma, actor, suggestionContactIds(row))
  if (!standing.canAct) throw contactForbidden(standing)
  const changed = await prisma.$transaction(tx => resolveSuggestion(tx, { row, actorUserId: actor.actor.actorId, to }))
  if (!changed) throw suggestionNotFound()
  await publishChange(row.organizationId, row.teamId)
  const scope = await resolveCommsConversationScope(prisma, actor)
  const updated = await prisma.commsContactSuggestion.findUniqueOrThrow({ where: { id: row.id } })
  const [view] = await suggestionViews(deps, actor, scope!, [{ row: updated, record: shown.record }])
  if (!view) throw suggestionNotFound()
  return view
}
