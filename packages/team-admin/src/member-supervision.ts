import type { Prisma, PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import {
  MEMBER_SUPERVISION_SETTING_KEY,
  MemberSupervisionEntrySchema,
  parseMemberSupervisionEntry,
  type MemberSupervisionEntry,
  type SupervisionAgeBand,
} from '@nessie/schemas'

/**
 * Whether a person is supervised in a team: the one read and the one write
 * (docs/standards/member-supervision.md).
 *
 * Stored as Nessie's own extension data beside UOA's member, in the existing
 * settings table: one person-scope `ScopedSetting` row per person under
 * `member.supervision`, whose value maps each team that supervises the person
 * to its entry (`{ "<teamId>": { "ageBand": "8-9" } }`). A person-scope row
 * names no team, and supervision is a fact of one team, so the team is the
 * key inside the value rather than a new table. The generic settings route
 * and `writeScopedSetting` both refuse the key, so this file is the only
 * writer, and nothing resolves it through the cascade: an organisation or
 * team row of it cannot exist.
 *
 * Server code that asks "is this person supervised in this team" asks
 * `readMemberSupervision` and nothing else.
 */

type SupervisionReader = Pick<PrismaClient, 'scopedSetting'> | Prisma.TransactionClient
type SupervisionWriter = Pick<PrismaClient, '$executeRaw' | '$queryRaw'> | Prisma.TransactionClient

export type MemberSupervisionTarget = { organizationId: string; teamId: string; userId: string }

/** Each asked-for person's entry in one team; a person the team does not supervise is absent. */
const readEntries = async (
  db: SupervisionReader,
  input: { organizationId: string; teamId: string; userIds: readonly string[] },
): Promise<Map<string, MemberSupervisionEntry>> => {
  const userIds = [...new Set(input.userIds)]
  if (userIds.length === 0) return new Map()
  const rows = await db.scopedSetting.findMany({
    where: {
      organizationId: input.organizationId,
      scope: 'user',
      userId: { in: userIds },
      key: MEMBER_SUPERVISION_SETTING_KEY,
    },
    select: { userId: true, value: true },
  })
  const entries = new Map<string, MemberSupervisionEntry>()
  for (const row of rows) {
    if (!row.userId || !userIds.includes(row.userId)) continue
    const entry = parseMemberSupervisionEntry(row.value, input.teamId)
    if (entry) entries.set(row.userId, entry)
  }
  return entries
}

/** The member's entry in this team, or null when the team does not supervise them. */
export const readMemberSupervision = async (
  db: SupervisionReader,
  target: MemberSupervisionTarget,
): Promise<MemberSupervisionEntry | null> =>
  (await readEntries(db, { ...target, userIds: [target.userId] })).get(target.userId) ?? null

/** The same read for several people of one team: the ids of those it supervises. */
export const readSupervisedMemberIds = async (
  db: SupervisionReader,
  input: { organizationId: string; teamId: string; userIds: readonly string[] },
): Promise<Set<string>> => new Set((await readEntries(db, input)).keys())

export type WriteMemberSupervisionInput = MemberSupervisionTarget & {
  supervised: boolean
  ageBand: SupervisionAgeBand | null
  /** The admin making the change; recorded on the row like any setting write. */
  updatedByUserId: string
  /** When a new mark is made; the present. Tests name an earlier moment. */
  now?: Date
}

/**
 * Marks or unmarks one member in one team, leaving every other team's entry
 * as it was. One statement each way, so two admins of different teams writing
 * the same person at once cannot lose each other's entry. The caller decides
 * who may make the change (the route) and audits it in the same transaction.
 *
 * A new mark records when it was made (`since`, from the clock that stamps
 * messages); marking someone already marked — a new age band — keeps the time
 * they were first marked, so the supervisors' read does not move.
 */
export const writeMemberSupervision = async (
  db: SupervisionWriter,
  input: WriteMemberSupervisionInput,
): Promise<MemberSupervisionEntry | null> => {
  if (!input.supervised) {
    await db.$executeRaw`
      UPDATE "scoped_settings"
      SET "value" = (
          CASE WHEN jsonb_typeof("value") = 'object' THEN "value" ELSE '{}'::jsonb END
        ) - ${input.teamId}::text,
        "updated_by_user_id" = ${input.updatedByUserId}::uuid,
        "updated_at" = NOW()
      WHERE "organization_id" = ${input.organizationId}::uuid
        AND "scope" = 'user'::"SettingScope"
        AND "user_id" = ${input.userId}::uuid
        AND "key" = ${MEMBER_SUPERVISION_SETTING_KEY}
    `
    return null
  }
  // On conflict, the team's earlier `since` wins over this one when there is one.
  const patch = JSON.stringify({ [input.teamId]: MemberSupervisionEntrySchema.parse({
    ageBand: input.ageBand, since: (input.now ?? new Date()).toISOString(),
  }) })
  const rows = await db.$queryRaw<Array<{ entry: unknown }>>`
    INSERT INTO "scoped_settings" (
      "id", "organization_id", "scope", "team_id", "user_id", "key", "value",
      "locked", "updated_by_user_id", "created_at", "updated_at"
    ) VALUES (
      gen_random_uuid(), ${input.organizationId}::uuid, 'user'::"SettingScope",
      NULL, ${input.userId}::uuid, ${MEMBER_SUPERVISION_SETTING_KEY}, ${patch}::jsonb,
      false, ${input.updatedByUserId}::uuid, NOW(), NOW()
    )
    ON CONFLICT ("organization_id", "user_id", "key") WHERE "scope" = 'user'::"SettingScope"
    DO UPDATE SET "value" = (
        CASE WHEN jsonb_typeof("scoped_settings"."value") = 'object'
          THEN "scoped_settings"."value" ELSE '{}'::jsonb END
      ) || jsonb_build_object(${input.teamId}::text, (EXCLUDED."value" -> ${input.teamId}::text)
        || jsonb_strip_nulls(jsonb_build_object('since', CASE
          WHEN jsonb_typeof("scoped_settings"."value" -> ${input.teamId}::text) = 'object'
            THEN "scoped_settings"."value" -> ${input.teamId}::text -> 'since' END))),
      "updated_by_user_id" = EXCLUDED."updated_by_user_id",
      "updated_at" = NOW()
    RETURNING "value" -> ${input.teamId}::text AS "entry"
  `
  return MemberSupervisionEntrySchema.parse(rows[0]?.entry)
}

/**
 * From when the team's admins may read what the member said: when this team
 * marked them (`since`). Null when the entry has no readable time, which the
 * supervisors' read takes as "nothing is readable", never as "always".
 */
export const supervisedReadableSince = (entry: MemberSupervisionEntry): Date | null => {
  const since = entry.since ? new Date(entry.since) : null
  return since && !Number.isNaN(since.getTime()) ? since : null
}

/**
 * Takes a member just marked supervised out of every protected (admin-only)
 * project of that team — the parents' project behind a family's Safe is one —
 * in the transaction that writes the mark, and answers which projects they
 * left so the mark's audit row can name them. Adding them back is refused
 * (`POST /api/projects/:projectId/members`), so the two together keep a
 * supervised member out of every protected project, whichever came first.
 */
export const removeFromProtectedProjectsInTransaction = async (
  tx: Prisma.TransactionClient,
  target: MemberSupervisionTarget,
): Promise<string[]> => {
  const memberships = await tx.projectMember.findMany({
    where: { userId: target.userId, project: { organizationId: target.organizationId, visibility: 'protected',
      AND: [projectInTeamWhere(target.teamId)] } },
    select: { projectId: true },
    orderBy: { projectId: 'asc' },
  })
  const projectIds = memberships.map((membership) => membership.projectId)
  if (projectIds.length > 0) {
    await tx.projectMember.deleteMany({ where: { userId: target.userId, projectId: { in: projectIds } } })
  }
  return projectIds
}
