import type { AuthorizedActionContext, CommsContactSuggestionListResponse } from '@nessie/schemas'

import { visibleCommsTeamIds } from '../access.js'
import { resolveCommsConversationScope, type CommsConversationScope } from '../conversation-query.js'
import { combinedStanding, contactForbidden } from './access.js'
import type { ContactServiceDeps } from './deps.js'
import { suggestionNotFound } from './errors.js'
import {
  loadVisibleSuggestions, resolveSuggestion, suggestionContactIds, suggestionViews,
} from './suggestion-rows.js'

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
