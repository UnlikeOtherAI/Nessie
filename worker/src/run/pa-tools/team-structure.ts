import {
  createProjectForUser,
  createTeamForUser,
  listBoards,
  listProjectsForUser,
  ProjectValidationError,
  UoaBoundOrganizationError,
} from '@nessie/team-admin'
import { z } from 'zod'
import { readWorkerTeamDescriptor } from '../../authority/team-directory.js'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireOrganizationAdminMember } from './access.js'
import { resolveOperatorAwareMember } from './project-operator.js'
import { withBoardTypes } from './ticket-hierarchy-lines.js'
import { formatBoardStructureLines, formatProjectMarkdownLink, formatSection } from './tool-output.js'

/** Route-mirrored project work remains inside the original canonical Team. */
const formatTeamRef = (team: { id: string; name: string }): string =>
  `"${team.name}" (teamId=${team.id})`

const ProjectListInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'query cannot be blank — omit it to list every project you can see.')
    .optional(),
})

/** Restricted project reads retain their explicit product disclosure basis. */
const recordProjectDirectoryRead = (
  context: Pick<BuiltinToolRuntimeContext, 'consumedSources'>,
  viewer: { isOrganizationAdmin: boolean },
  projectIds: readonly string[],
): void => {
  const sink = context.consumedSources
  if (!sink || viewer.isOrganizationAdmin) return
  for (const projectId of projectIds) {
    sink.add({ scopeId: projectId, scopeType: 'project' })
  }
}

export const runProjectListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ProjectListInputSchema.parse(input)
  const { member } = await resolveOperatorAwareMember(context)

  const projects = await listProjectsForUser(context.prisma, {
    isOrganizationAdmin: member.isOrganizationAdmin,
    organizationId: member.organizationId,
    userId: member.userId,
  })
  const team = await readWorkerTeamDescriptor()

  recordProjectDirectoryRead(context, member, projects.map((project) => project.id))

  // Narrowing is a filter over an already-authorized list, never a second
  // query: a project matches on its own name or on any of its teams' names.
  const needle = args.query?.toLowerCase()
  const matches = projects.filter((project) => {
    if (!needle) return true
    if (project.name.toLowerCase().includes(needle)) return true
    return team.name.toLowerCase().includes(needle)
  })

  // Each project is a link, as project_create's is: its last segment is the
  // projectId a later call takes. A team has no page to link, so it keeps
  // beside its name the teamId channel_create takes.
  const lines = matches.map((project) => {
    return `- ${formatProjectMarkdownLink(project)} | team: ${formatTeamRef(team)}`
  })

  const empty = needle
    ? `No project you can see matches "${args.query}".`
    : 'No projects are visible to you.'

  return {
    inputSummary: needle ? `query="${args.query}"` : 'all',
    outputPreview: formatSection(`Projects (${lines.length})`, lines) || empty,
    toolName: 'project_list',
  }
}

const ProjectCreateInputSchema = z.object({
  name: z.string().min(1, 'name is required.'),
  teamId: z.string().uuid(),
})

export const runProjectCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ProjectCreateInputSchema.parse(input)
  const { member } = await resolveOperatorAwareMember(context)

  let project
  try {
    project = await createProjectForUser(context.prisma, {
      name: args.name,
      organizationId: member.organizationId,
      teamId: args.teamId,
      userId: member.userId,
    })
  } catch (error) {
    // The route turns this into a 400; the message is already written for a
    // person, so it travels to the model as it is.
    if (error instanceof ProjectValidationError) throw new Error(error.message)
    throw error
  }

  // Data a person can be handed as it is, like agent_create's: a raw
  // `projectId=<uuid>` is copied into the reply as it stands. The id a later
  // call takes (channel_create, team_create) is the link's last segment. The
  // team stays in the result too, with the teamId channel_create takes, so
  // that call never depends on the model still holding this call's arguments.
  // Not creating a second channel unasked is a rule in the tool's description
  // and the Designer's prompt, not an instruction inside its result.
  // Its board, by column id, so the one it starts with is shaped rather than a
  // second made beside it.
  const [team, boards] = await Promise.all([
    readWorkerTeamDescriptor(),
    listBoards(context.prisma, { id: project.id, organizationId: member.organizationId })
      .then((found) => withBoardTypes(context.prisma, found)),
  ])
  return {
    inputSummary: `name="${args.name}" teamId=${args.teamId}`,
    outputPreview: [
      `Created project ${formatProjectMarkdownLink(project)}`
      + ` in team ${formatTeamRef(team)}`,
      'You are its only member — nobody else was added. Anyone you add later has the same rights in it as you.',
      'It already has its own #general channel, and its board:',
      ...boards.flatMap((board) => formatBoardStructureLines({ ...board, projectId: project.id })),
    ].join('\n'),
    toolName: 'project_create',
  }
}

const TeamCreateInputSchema = z.object({
  name: z.string().min(1, 'name is required.'),
  projectId: z.string().uuid(),
})

export const runTeamCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = TeamCreateInputSchema.parse(input)
  const { member } = await resolveOperatorAwareMember(context)

  requireOrganizationAdminMember(member, 'create a team')

  let team
  try {
    team = await createTeamForUser(context.prisma, {
      name: args.name,
      organizationId: member.organizationId,
      projectId: args.projectId,
      userId: member.userId,
    })
  } catch (error) {
    if (error instanceof ProjectValidationError) throw new Error(error.message)
    // The route's own 403: inside a UOA-bound organisation a team is a UOA
    // team, so it is created upstream and never here.
    if (error instanceof UoaBoundOrganizationError) throw new Error(error.message)
    throw error
  }
  // The route's own 404: a project of another organisation is indistinguishable
  // from one that does not exist.
  if (!team) {
    throw new Error('Project not found. Resolve it with project_list first.')
  }

  // The project as a link, the team by name with the teamId channel_create
  // takes; what to do with it is the tool description's to say. The project's
  // name is directory material, stamped as project_list stamps it.
  const project = await context.prisma.project.findUnique({
    where: { id: team.projectId },
    select: { id: true, name: true },
  })
  recordProjectDirectoryRead(context, member, [team.projectId])
  return {
    inputSummary: `name="${args.name}" projectId=${args.projectId}`,
    outputPreview: [
      `Created team ${formatTeamRef(team)} in `
      + formatProjectMarkdownLink(project ?? { id: team.projectId, name: 'project' }),
      'You are its only member and its owner — nobody else was added.',
    ].join('\n'),
    toolName: 'team_create',
  }
}
