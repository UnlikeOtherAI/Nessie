import { Prisma } from '@prisma/client'
import { NO_SELECTED_TEAM_ID, selectedTeamIdOf } from '@nessie/db'
import type { AgentStoreAudience, AuthorizedActionContext } from '@nessie/schemas'

/**
 * Who sees a listing — the one rule (docs/plans/2026-10-05-agent-store/
 * 01-product.md → P1; 03-architecture.md, invariant 3):
 *
 * ```text
 * status = listed AND (
 *      audience = global
 *   OR audience = organization AND organization_id = viewer.organizationId
 *   OR audience = team AND organization_id = viewer.organizationId
 *                      AND team_id = viewer.teamId )
 * ```
 *
 * A listed listing is a catalogue entry, not team content: an organisation
 * listing is on every team of its organisation, as an app is on every team's
 * `/admin/apps`. A team listing is the one arm that names the selected team,
 * and it names it for an organisation owner or admin too. A listing that is
 * not visible answers as a missing one.
 *
 * The arms are data (`agentListingAudienceArms`), rendered twice: as a Prisma
 * filter for every read that has one, and as a SQL fragment for the ranked
 * search, which Prisma cannot express. Both renderers walk the same arms, so
 * the two can never disagree.
 */

/** The reader: who they are and where they stand. `teamId` is the selected team, never one a request named. */
export type AgentStoreViewer = {
  organizationId: string
  teamId: string
  userId: string
}

/** The viewer a request stands as: its organisation, its selected team (never a requested one) and its person. */
export const agentStoreViewerOf = (actor: AuthorizedActionContext): AgentStoreViewer => ({
  organizationId: actor.tenant.organizationId,
  teamId: selectedTeamIdOf(actor.tenant),
  userId: actor.actor.actorId,
})

/** The listing columns an arm pins to the viewer. */
type PinnedColumn = 'organizationId' | 'teamId'

/** One audience and the columns it pins: a listing is visible through it when every pin equals the viewer's. */
export type AgentListingAudienceArm = {
  audience: AgentStoreAudience
  pins: Partial<Record<PinnedColumn, string>>
}

/** The only status anyone but a listing's managers can see. */
export const VISIBLE_AGENT_LISTING_STATUS = 'listed' as const

const SQL_COLUMN: Record<PinnedColumn | 'audience' | 'status', string> = {
  audience: 'audience',
  organizationId: 'organization_id',
  status: 'status',
  teamId: 'team_id',
}

/**
 * An id that matches nothing for one the caller left empty: `undefined` is "no
 * filter" to Prisma, so an untyped caller must never widen an arm by omission.
 */
const pinned = (id: string): string => id || NO_SELECTED_TEAM_ID

export const agentListingAudienceArms = (viewer: AgentStoreViewer): readonly AgentListingAudienceArm[] => {
  const organizationId = pinned(viewer.organizationId)
  return [
    { audience: 'global', pins: {} },
    { audience: 'organization', pins: { organizationId } },
    { audience: 'team', pins: { organizationId, teamId: pinned(viewer.teamId) } },
  ]
}

/**
 * The Prisma filter. Compose it with `AND: [agentListingVisibleWhere(viewer), …]`
 * — never spread it beside another `OR`/`AND`, which would replace it.
 */
export const agentListingVisibleWhere = (viewer: AgentStoreViewer): Prisma.AgentListingWhereInput => ({
  AND: [
    { status: VISIBLE_AGENT_LISTING_STATUS },
    { OR: agentListingAudienceArms(viewer).map((arm) => ({ audience: arm.audience, ...arm.pins })) },
  ],
})

/**
 * The listings a viewer might manage: those published from their selected
 * team of their organisation, whatever their status — a draft and a manager's
 * view are that team's content (03-architecture.md, invariant 10). This only
 * bounds the candidates; whether the viewer manages one is decided per row by
 * `resolveListingManageAuthority`, live, and a row it refuses is dropped.
 */
export const agentListingManageCandidatesWhere = (viewer: AgentStoreViewer): Prisma.AgentListingWhereInput => ({
  organizationId: pinned(viewer.organizationId),
  teamId: pinned(viewer.teamId),
})

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/

/**
 * The same rule as a SQL fragment over `alias` (a lower-case identifier the
 * caller wrote, e.g. `l` in `FROM "agent_listings" AS l`). Every value is a
 * bound parameter; only the alias and the fixed column names are raw.
 */
export const agentListingVisibleSql = (viewer: AgentStoreViewer, alias: string): Prisma.Sql => {
  if (!IDENTIFIER.test(alias)) throw new Error(`agentListingVisibleSql: "${alias}" is not a plain SQL alias`)
  const column = (name: keyof typeof SQL_COLUMN): Prisma.Sql => Prisma.raw(`${alias}."${SQL_COLUMN[name]}"`)
  const arms = agentListingAudienceArms(viewer).map((arm) => {
    const conditions = [
      Prisma.sql`${column('audience')} = ${arm.audience}::"AgentListingAudience"`,
      ...(Object.entries(arm.pins) as Array<[PinnedColumn, string]>)
        .map(([name, value]) => Prisma.sql`${column(name)} = ${value}::uuid`),
    ]
    return Prisma.sql`(${Prisma.join(conditions, ' AND ')})`
  })
  return Prisma.sql`(${column('status')} = ${VISIBLE_AGENT_LISTING_STATUS}::"AgentListingStatus" AND (${
    Prisma.join(arms, ' OR ')
  }))`
}
