import { Prisma, type PrismaClient } from '@prisma/client'

import { projectCountsInclude, type ProjectWithCounts } from './project-access.js'

/**
 * A project's abbreviation is unique in its team among live projects
 * (docs/standards/ticket-numbers-and-dependencies.md). The database holds the
 * rule (`projects_team_abbreviation_key`) and gives a project one when nobody
 * chose it; this names the refusal when somebody chose one already in use.
 */
export class ProjectAbbreviationTakenError extends Error {
  constructor(readonly abbreviation: string) {
    super(`Another project in this team already uses the abbreviation ${abbreviation}.`)
    this.name = 'ProjectAbbreviationTakenError'
  }
}

/**
 * Run a project write that sets `chosen`. Nothing else such a write sets is
 * unique, so a duplicate is the abbreviation. With none chosen the database
 * picks a free one and the write runs as it is.
 */
export const refuseTakenAbbreviation = async <T>(
  chosen: string | undefined, write: () => Promise<T>,
): Promise<T> => {
  try {
    return await write()
  } catch (error) {
    if (chosen && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new ProjectAbbreviationTakenError(chosen)
    }
    throw error
  }
}

/**
 * Change a project's own fields, for the project settings route and
 * `nessie_project_update`. The caller has decided who may
 * (`canModifyProject`) and checked any picture it names.
 */
export const updateProjectFields = (
  prisma: PrismaClient,
  projectId: string,
  fields: Pick<Prisma.ProjectUpdateInput, 'avatarEmoji' | 'name' | 'visibility'>
    & { abbreviation?: string; avatarAttachmentId?: string | null; description?: string | null },
): Promise<ProjectWithCounts> => refuseTakenAbbreviation(fields.abbreviation, () => prisma.project.update({
  where: { id: projectId },
  data: fields as Prisma.ProjectUncheckedUpdateInput,
  include: projectCountsInclude,
}))
