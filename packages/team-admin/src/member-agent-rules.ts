import type { Prisma, PrismaClient } from '@prisma/client'
import {
  EMPTY_MEMBER_AGENT_RULES,
  MEMBER_AGENT_RULES_SETTING_KEY,
  MEMBER_SUPERVISION_SETTING_KEY,
  MemberAgentRulesEntrySchema,
  parseMemberAgentRulesEntry,
  parseMemberSupervisionEntry,
  parseSupervisedMembersGuidance,
  SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY,
  SupervisedMembersGuidanceValueSchema,
  type GuidanceLine,
  type MemberAgentRulesEntry,
  type MemberSupervisionEntry,
} from '@nessie/schemas'

/**
 * A member's agent rules — guidance, agent hours and the agents a supervised
 * member may use — stored and read (docs/standards/member-agent-rules.md).
 *
 * Stored the way supervision is: one person-scope `ScopedSetting` row per
 * person under `member.agentRules`, whose value maps each team to its entry,
 * and one team-scope row under `supervision.teamGuidance` for the lines every
 * supervised member of a team gets. No table: a member has at most a few
 * dozen short lines, read whole at each run's admission, and the settings
 * table already deletes a team's rows with the team. The generic settings
 * route and `writeScopedSetting` refuse both keys, so this file is the only
 * writer and nothing resolves them through the cascade.
 *
 * Writes lock the row (`SELECT … FOR UPDATE`) inside the caller's transaction
 * and replace only this team's entry, so two admins changing the same person
 * at once — even in different teams — keep each other's changes.
 */

type Reader = Pick<PrismaClient, 'scopedSetting'> | Prisma.TransactionClient

export type MemberRulesTarget = { organizationId: string; teamId: string; userId: string }

/** The member's rules in this team; no row or a malformed one reads as none. */
export const readMemberAgentRules = async (db: Reader, target: MemberRulesTarget): Promise<MemberAgentRulesEntry> => {
  const row = await db.scopedSetting.findFirst({
    where: { organizationId: target.organizationId, scope: 'user', userId: target.userId,
      key: MEMBER_AGENT_RULES_SETTING_KEY },
    select: { value: true },
  })
  return (row ? parseMemberAgentRulesEntry(row.value, target.teamId) : null) ?? EMPTY_MEMBER_AGENT_RULES
}

/** The lines for every supervised member of a team. */
export const readSupervisedMembersGuidance = async (
  db: Reader, team: { organizationId: string; teamId: string },
): Promise<GuidanceLine[]> => {
  const row = await db.scopedSetting.findFirst({
    where: { organizationId: team.organizationId, scope: 'team', teamId: team.teamId,
      key: SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY },
    select: { value: true },
  })
  return row ? parseSupervisedMembersGuidance(row.value) : []
}

export type MemberRunRules = {
  supervision: MemberSupervisionEntry | null
  rules: MemberAgentRulesEntry
  /** The team's lines for every supervised member; empty when the member is not supervised. */
  supervisedLines: GuidanceLine[]
}

/**
 * Everything a run's admission needs about the person it works for, in at
 * most two reads: their supervision and their rules in one, the team's lines
 * for supervised members only when they are supervised.
 */
export const readMemberRunRules = async (db: Reader, target: MemberRulesTarget): Promise<MemberRunRules> => {
  const rows = await db.scopedSetting.findMany({
    where: { organizationId: target.organizationId, scope: 'user', userId: target.userId,
      key: { in: [MEMBER_SUPERVISION_SETTING_KEY, MEMBER_AGENT_RULES_SETTING_KEY] } },
    select: { key: true, value: true },
  })
  const valueOf = (key: string) => rows.find((row) => row.key === key)?.value
  const supervision = parseMemberSupervisionEntry(valueOf(MEMBER_SUPERVISION_SETTING_KEY), target.teamId)
  const rules = parseMemberAgentRulesEntry(valueOf(MEMBER_AGENT_RULES_SETTING_KEY), target.teamId)
    ?? EMPTY_MEMBER_AGENT_RULES
  const supervisedLines = supervision ? await readSupervisedMembersGuidance(db, target) : []
  return { supervision, rules, supervisedLines }
}

/**
 * The agents a person may use in a team, or null for every agent: a list
 * applies only while they are supervised there, and an empty list is all.
 */
export const readMemberAllowedAgentIds = async (db: Reader, target: MemberRulesTarget): Promise<string[] | null> => {
  const { supervision, rules } = await readMemberRunRules(db, target)
  return supervision && rules.allowedAgentIds.length > 0 ? rules.allowedAgentIds : null
}

/**
 * Whether the person may use this agent in this team. Their own Personal
 * Assistant is always allowed — the organisation's one assistant row, which
 * works for whoever talks to it — and every other agent is allowed unless they
 * are supervised there with a list that leaves it out.
 */
export const isAgentAllowedForMember = (
  allowedAgentIds: readonly string[] | null,
  agent: { id: string; agentKind: string },
): boolean => allowedAgentIds === null || allowedAgentIds.includes(agent.id)
  || agent.agentKind === 'personal_assistant'

/**
 * Of the agents named, those this person may not use in this team. An id
 * that names no agent is not listed: the caller's own lookup answers it.
 */
export const agentsRefusedToMember = async (
  db: Pick<PrismaClient, 'scopedSetting' | 'agent'>, target: MemberRulesTarget, agentIds: readonly string[],
): Promise<string[]> => {
  if (agentIds.length === 0) return []
  const allowed = await readMemberAllowedAgentIds(db, target)
  if (!allowed) return []
  const agents = await db.agent.findMany({
    where: { id: { in: [...new Set(agentIds)] } }, select: { id: true, agentKind: true },
  })
  return agents.filter((agent) => !isAgentAllowedForMember(allowed, agent)).map((agent) => agent.id)
}

/** Changes one member's rules in one team, leaving every other team's entry as it was. */
export const writeMemberAgentRules = async (
  tx: Prisma.TransactionClient,
  target: MemberRulesTarget & { updatedByUserId: string },
  change: (current: MemberAgentRulesEntry) => MemberAgentRulesEntry,
): Promise<{ before: MemberAgentRulesEntry; after: MemberAgentRulesEntry }> => {
  await tx.$executeRaw`
    INSERT INTO "scoped_settings" (
      "id", "organization_id", "scope", "team_id", "user_id", "key", "value",
      "locked", "updated_by_user_id", "created_at", "updated_at"
    ) VALUES (
      gen_random_uuid(), ${target.organizationId}::uuid, 'user'::"SettingScope",
      NULL, ${target.userId}::uuid, ${MEMBER_AGENT_RULES_SETTING_KEY}, '{}'::jsonb,
      false, ${target.updatedByUserId}::uuid, NOW(), NOW()
    )
    ON CONFLICT ("organization_id", "user_id", "key") WHERE "scope" = 'user'::"SettingScope" DO NOTHING
  `
  const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`
    SELECT "value" FROM "scoped_settings"
    WHERE "organization_id" = ${target.organizationId}::uuid AND "scope" = 'user'::"SettingScope"
      AND "user_id" = ${target.userId}::uuid AND "key" = ${MEMBER_AGENT_RULES_SETTING_KEY}
    FOR UPDATE
  `
  const before = parseMemberAgentRulesEntry(row?.value, target.teamId) ?? EMPTY_MEMBER_AGENT_RULES
  const after = MemberAgentRulesEntrySchema.parse(change(before))
  const patch = JSON.stringify({ [target.teamId]: after })
  await tx.$executeRaw`
    UPDATE "scoped_settings"
    SET "value" = (CASE WHEN jsonb_typeof("value") = 'object' THEN "value" ELSE '{}'::jsonb END) || ${patch}::jsonb,
      "updated_by_user_id" = ${target.updatedByUserId}::uuid, "updated_at" = NOW()
    WHERE "organization_id" = ${target.organizationId}::uuid AND "scope" = 'user'::"SettingScope"
      AND "user_id" = ${target.userId}::uuid AND "key" = ${MEMBER_AGENT_RULES_SETTING_KEY}
  `
  return { before, after }
}

/** Changes the team's lines for every supervised member, under the row's lock. */
export const writeSupervisedMembersGuidance = async (
  tx: Prisma.TransactionClient,
  team: { organizationId: string; teamId: string; updatedByUserId: string },
  change: (current: GuidanceLine[]) => GuidanceLine[],
): Promise<{ before: GuidanceLine[]; after: GuidanceLine[] }> => {
  await tx.$executeRaw`
    INSERT INTO "scoped_settings" (
      "id", "organization_id", "scope", "team_id", "user_id", "key", "value",
      "locked", "updated_by_user_id", "created_at", "updated_at"
    ) VALUES (
      gen_random_uuid(), ${team.organizationId}::uuid, 'team'::"SettingScope",
      ${team.teamId}::uuid, NULL, ${SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY}, '{"lines":[]}'::jsonb,
      false, ${team.updatedByUserId}::uuid, NOW(), NOW()
    )
    ON CONFLICT ("team_id", "key") WHERE "scope" = 'team'::"SettingScope" DO NOTHING
  `
  const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`
    SELECT "value" FROM "scoped_settings"
    WHERE "team_id" = ${team.teamId}::uuid AND "scope" = 'team'::"SettingScope"
      AND "key" = ${SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY}
    FOR UPDATE
  `
  const before = parseSupervisedMembersGuidance(row?.value)
  const after = SupervisedMembersGuidanceValueSchema.parse({ lines: change(before) }).lines
  await tx.$executeRaw`
    UPDATE "scoped_settings"
    SET "value" = ${JSON.stringify({ lines: after })}::jsonb,
      "updated_by_user_id" = ${team.updatedByUserId}::uuid, "updated_at" = NOW()
    WHERE "team_id" = ${team.teamId}::uuid AND "scope" = 'team'::"SettingScope"
      AND "key" = ${SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY}
  `
  return { before, after }
}
