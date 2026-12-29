import { Prisma, type PrismaClient } from '@prisma/client'
import {
  lexicalCoverageTerms,
  lexicalWords,
  searchTerms,
  type EntitySearchGenerator,
  type GeneratorQuery,
  type SearchHit,
  type SearchViewer,
} from '@nessie/retrieval'
import { channelInTeamSql } from '@nessie/db'
import {
  buildEntityPath, privateAgentHomeKey, sharedAgentDmKey, type AuthorizedActionContext, type SearchPassage,
} from '@nessie/schemas'
import { buildAgentEntitlementWhere, prepareAgentEntitlementScope } from '@nessie/team-admin'

/**
 * Finding a room by its name or description
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 *
 * The directory's read rule (`readChannelForViewer`) sits inside the one
 * statement that ranks and limits the rooms, so a room the viewer may not see
 * never takes a place before the limit: the selected team, a live, unarchived
 * room that is not a dashboard conversation or a Clients room, and then a room
 * the viewer is in or a public standard room (both read in full), or a
 * protected standard room, which is found by its name alone and answered with
 * the limited card. Words use the `simple` configuration, so a name is matched
 * in its own language; a misspelt name is caught by trigram word similarity.
 * A team's rooms are few, so neither needs an index.
 */

export type AdmittedChannelRow = {
  id: string
  label: string
  agent_home_label: string | null
  description: string | null
  visibility: 'public' | 'protected' | 'private'
  access: 'full' | 'limited'
  team_id: string
  project_name: string
  project_channel_root: boolean
  type: string
  updated_at: Date
  exact: boolean
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** pg_trgm word similarity a misspelt name or description must reach. */
const NEAR_NAME_FLOOR = 0.5
const WORD = /[\p{L}\p{M}\p{N}]+/gu
const PASSAGE_LENGTH = 180
const TITLE_MAX = 300

/** Activity and the room header use the current agent name for the viewer's unnamed direct chat.
 * Admit the agent independently of the channel. A binding alone cannot disclose its current name. */
const agentHomeKeys = async (
  prisma: PrismaClient, { organizationId, teamId, userId }: SearchViewer, sourceActor?: AuthorizedActionContext,
) => {
  const scope = await prepareAgentEntitlementScope(prisma, {
    organizationId, teamId, userId, includeUnbound: false, readableMailboxIds: [],
    ...(sourceActor ? { sourceActor } : {}),
  })
  if (!scope) return []
  const agents = await prisma.agent.findMany({
    where: {
      ...buildAgentEntitlementWhere(scope),
      bindings: { some: { principalUserId: null, channel: {
        organizationId, teamId, type: 'dm', visibility: 'private', slug: null, systemChannelType: null,
        dashboardId: null, deletedAt: null, archivedAt: null, members: { some: { userId } },
      } } },
    },
    select: { id: true },
  })
  return agents.flatMap(({ id: agentId }) => [
    { agentId, key: privateAgentHomeKey({ agentId, organizationId, ownerUserId: userId }) },
    { agentId, key: sharedAgentDmKey({ agentId, organizationId, teamId, userId }) },
  ])
}

export const searchAdmittedChannels = async (
  prisma: PrismaClient,
  viewer: SearchViewer,
  query: Pick<GeneratorQuery, 'text' | 'lexical' | 'exactIds'>,
  take: number,
  sourceActor?: AuthorizedActionContext,
): Promise<AdmittedChannelRow[]> => {
  const exactIds = query.exactIds.filter((id) => UUID.test(id))
  if (!query.lexical && exactIds.length === 0) return []
  const team = viewer.teamId
  const homes = await agentHomeKeys(prisma, viewer, sourceActor)
  const label = Prisma.sql`coalesce(home_agent.name, c.label)`
  const full = Prisma.sql`(
    EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ${viewer.userId}::uuid)
    OR (c.type = 'standard' AND c.system_channel_type IS NULL AND c.visibility = 'public'))`
  // A limited card shows no description, so a protected room is never matched by one.
  const document = Prisma.sql`to_tsvector('simple',
    ${label} || ' ' || CASE WHEN ${full} THEN coalesce(c.description, '') ELSE '' END)`
  const words = query.lexical
    ? Prisma.sql`(${document} @@ to_tsquery('simple', ${query.lexical}))`
    : Prisma.sql`FALSE`
  // Like the words arm, a room is near when any query word is near a word of
  // the name (or, read in full, the description): a typo in one word.
  const terms = lexicalWords(query.lexical)
  const near = (term: string) => Prisma.sql`GREATEST(word_similarity(${term}, lower(${label})),
    CASE WHEN ${full} THEN word_similarity(${term}, lower(coalesce(c.description, ''))) ELSE 0 END)`
  const nearness = terms.length > 0 ? Prisma.sql`GREATEST(${Prisma.join(terms.map(near))})` : null
  // Words matched lead, so a room whose name holds every word beats one that holds some.
  const covered = Prisma.sql`(SELECT count(*) FROM unnest(${lexicalCoverageTerms(query.lexical)}::text[]) AS w(term)
    WHERE ${document} @@ to_tsquery('simple', w.term))`
  const exact = exactIds.length > 0
    ? Prisma.sql`(c.id IN (${Prisma.join(exactIds.map((id) => Prisma.sql`${id}::uuid`))}))`
    : Prisma.sql`FALSE`
  // Exact references lead, then word matches by rank, then near names; ties by name and id.
  const order = [
    ...exactIds.length > 0 ? [Prisma.sql`${exact} DESC`] : [],
    ...query.lexical
      ? [Prisma.sql`${words} DESC`, Prisma.sql`${covered} DESC`,
        Prisma.sql`ts_rank_cd(${document}, to_tsquery('simple', ${query.lexical})) DESC`]
      : [],
    ...nearness ? [Prisma.sql`${nearness} DESC`] : [],
    Prisma.sql`lower(${label})`, Prisma.sql`c.id`,
  ]
  const nearMatch = nearness ? Prisma.sql`${nearness} >= ${NEAR_NAME_FLOOR}` : Prisma.sql`FALSE`
  return await prisma.$queryRaw<AdmittedChannelRow[]>(Prisma.sql`
    SELECT c.id, ${label} AS label, home_agent.name AS agent_home_label,
           c.description, c.visibility::text AS visibility, c.team_id, c.updated_at,
           CASE WHEN ${full} THEN 'full' ELSE 'limited' END AS access,
           p.name AS project_name, p.channel_root AS project_channel_root, c.type::text AS type, ${exact} AS exact
    FROM channels c
    JOIN projects p ON p.id = c.project_id
    LEFT JOIN unnest(${homes.map(({ key }) => key)}::text[], ${homes.map(({ agentId }) => agentId)}::uuid[])
      AS home(dm_key, agent_id)
      ON home.dm_key = c.dm_key AND c.team_id = ${team}::uuid AND c.type = 'dm'
      AND c.visibility = 'private' AND c.slug IS NULL AND c.system_channel_type IS NULL
    LEFT JOIN agents home_agent ON home_agent.id = home.agent_id
      AND home_agent.organization_id = c.organization_id AND home_agent.team_id = c.team_id
      AND home_agent.deleted_at IS NULL AND NOT home_agent.system_managed
      AND EXISTS (SELECT 1 FROM agent_bindings ab WHERE ab.channel_id = c.id
        AND ab.agent_id = home.agent_id AND ab.principal_user_id IS NULL)
      AND NOT EXISTS (SELECT 1 FROM agent_bindings ab WHERE ab.channel_id = c.id AND ab.agent_id <> home.agent_id)
      AND NOT EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id <> ${viewer.userId}::uuid)
    WHERE c.organization_id = ${viewer.organizationId}::uuid
      AND c.deleted_at IS NULL AND c.archived_at IS NULL AND c.dashboard_id IS NULL
      AND ${channelInTeamSql(Prisma.sql`c`, team, viewer.userId)}
      AND (${full} OR (c.type = 'standard' AND c.system_channel_type IS NULL AND c.visibility = 'protected'))
      AND (${exact} OR ${words} OR ${nearMatch})
    ORDER BY ${Prisma.join(order)}
    LIMIT ${take}`)
}

const wordAt = (text: string, terms: readonly string[]): number | undefined => {
  const words = [...text.normalize('NFC').toLowerCase().matchAll(WORD)]
  for (const term of terms) {
    const at = words.find((word) => word[0].startsWith(term))?.index
    if (at !== undefined) return at
  }
  return undefined
}

/** The name, or for a room read in full its description, where the query's words are. */
const channelPassage = (row: AdmittedChannelRow, terms: readonly string[]): SearchPassage | null => {
  if (wordAt(row.label, terms) !== undefined) return { text: row.label.slice(0, 400), field: 'name', label: null }
  const description = row.access === 'full' ? row.description?.normalize('NFC') : null
  const at = description ? wordAt(description, terms) : undefined
  if (!description || at === undefined) return null
  const start = Math.max(0, at - Math.floor(PASSAGE_LENGTH / 3))
  const end = Math.min(description.length, start + PASSAGE_LENGTH)
  return {
    text: `${start > 0 ? '…' : ''}${description.slice(start, end)}${end < description.length ? '…' : ''}`,
    field: 'description',
    label: null,
  }
}

/** Rooms in the shared search (`GET /api/v1/messaging/search`): one admitted statement per request. */
export const createChannelSearchGenerator = (
  prisma: PrismaClient, sourceActor: AuthorizedActionContext,
): EntitySearchGenerator<'channel'> => ({
  kind: 'channel',
  authority: 'local',
  usesQueryVector: false,
  search: async ({ viewer, query, take }) => {
    const terms = searchTerms(query.text)
    const rows = await searchAdmittedChannels(prisma, viewer, query, take, sourceActor)
    return {
      state: 'searched',
      hits: rows.map((row): SearchHit<'channel'> => ({
        card: {
          ref: { kind: 'channel', id: row.id },
          title: row.label.slice(0, TITLE_MAX),
          // A direct chat is in no project: the one its row sits in is the team's own.
          context: row.project_channel_root || row.type === 'dm' ? null : row.project_name.slice(0, TITLE_MAX),
          // A protected room the viewer is not in: its name, its project and the door to ask.
          state: row.access === 'limited' ? 'limited' : null,
          updatedAt: row.updated_at.toISOString(),
          destination: buildEntityPath('channel', { id: row.id }),
          visual: { type: 'room', visibility: row.visibility },
        },
        passage: channelPassage(row, terms),
        exact: row.exact,
        basis: { channelId: row.id },
      })),
    }
  },
})
