import type { Prisma, PrismaClient } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import { projectQualitySettingKey, StoredProjectQualityPreferencesSchema } from '@nessie/schemas'

/**
 * Whether a project still owes its first interview (docs/standards/project-kickoff.md).
 *
 * The skill writes `project-brief.md`, and that page is the record that it
 * happened: no flag to keep in step, and a brief a person wrote by hand counts
 * the same. Overview's card and the lead agent's prompt both ask here.
 */
export const PROJECT_KICKOFF_SKILL_SLUG = 'grill-me'
export const PROJECT_BRIEF_TITLE = 'project-brief.md'

/** An established project is not interrupted; a person can still ask for the interview at any time. */
const PROJECT_IS_NEW_MS = 30 * 24 * 60 * 60 * 1000

/** What says an agent leads projects, as `projectLeadRank` reads it. */
export const projectLeadAgentSelect = {
  recruitKey: true,
  skillSelections: {
    where: { loadMode: { in: ['available', 'always'] }, skill: { slug: PROJECT_KICKOFF_SKILL_SLUG } },
    select: { skillId: true },
  },
  toolPolicy: true,
} satisfies Prisma.AgentSelect
type ProjectLeadAgent = Prisma.AgentGetPayload<{ select: typeof projectLeadAgentSelect }>

/**
 * The agents a project's interview belongs to, best first: the CTO, one that
 * may run projects, or one somebody gave this skill to. An agent that merely
 * inherits the whole published catalogue leads nothing, so it is null.
 */
export const projectLeadRank = (agent: ProjectLeadAgent): number | null => {
  if (agent.recruitKey === 'cto') return 0
  const policy = agent.toolPolicy && typeof agent.toolPolicy === 'object' && !Array.isArray(agent.toolPolicy)
    ? agent.toolPolicy : {}
  if (policy['project_operator'] === true) return 1
  return agent.skillSelections.length > 0 ? 2 : null
}
export const isProjectLeadAgent = (agent: ProjectLeadAgent): boolean => projectLeadRank(agent) !== null

type KickoffReader = Pick<PrismaClient, 'knowledgePage' | 'project' | 'scopedSetting' | 'task'>

export const projectHasBrief = async (
  prisma: Pick<PrismaClient, 'knowledgePage'>, input: { organizationId: string; projectId: string },
): Promise<boolean> => await prisma.knowledgePage.count({
  where: {
    organizationId: input.organizationId, projectId: input.projectId, deletedAt: null, privateToAgentId: null,
    title: { in: [PROJECT_BRIEF_TITLE, 'project-brief'], mode: 'insensitive' },
  },
}) > 0

/** A new project with no brief whose people have not said they do not need one. */
export const projectOwesKickoff = async (
  prisma: KickoffReader,
  input: { now?: Date; organizationId: string; projectId: string; teamId: string | null | undefined },
): Promise<boolean> => {
  const { organizationId, projectId, teamId } = input
  if (!isSelectedTeam(teamId)) return false
  const project = await prisma.project.findFirst({
    where: { id: projectId, organizationId, channelRoot: false, deletedAt: null, archivedAt: null },
    select: { createdAt: true },
  })
  if (!project) return false
  const young = (input.now ?? new Date()).getTime() - project.createdAt.getTime() < PROJECT_IS_NEW_MS
  if (!young && await prisma.task.count({ where: { organizationId, projectId }, take: 1 }) > 0) return false
  const [brief, setting] = await Promise.all([
    projectHasBrief(prisma, { organizationId, projectId }),
    prisma.scopedSetting.findFirst({
      where: { organizationId, scope: 'team', teamId, key: projectQualitySettingKey(projectId) },
      select: { value: true },
    }),
  ])
  if (brief) return false
  const preferences = StoredProjectQualityPreferencesSchema.safeParse(setting?.value)
  return !(preferences.success && preferences.data.dismissed.includes('project_brief'))
}
