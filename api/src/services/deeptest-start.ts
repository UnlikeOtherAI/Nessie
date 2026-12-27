import type { AuthorizedActionContext, DeepTestRepositoryBodySchema } from '@nessie/schemas'
import type { z } from 'zod'

import {
  DeepTestServiceError,
  resolveDeepTestContext,
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import {
  encryptGitToken,
  normalizeTracks,
  triggerReviewJob,
  type ReviewLaunchOptions,
} from './deeptest-launch.js'
import { ORDINARY_PROJECT_TRACKS, requireReviewProject, type ReviewProject } from './deeptest-review-project.js'
import { canonicalRepoUrl } from './deeptest-review-sync.js'

type RepositoryInput = z.infer<typeof DeepTestRepositoryBodySchema>

/**
 * Sets the repository a project has reviewed. The stored access token was given for one repository, so
 * it is kept only while that stays the same; whoever sets it says they may have it reviewed.
 */
const saveRepository = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  project: ReviewProject,
  input: RepositoryInput,
) => {
  const repositoryUrl = canonicalRepoUrl(input.host, input.repository)
  const current = project.deepTestRepository
  const keptToken = current?.repositoryUrl === repositoryUrl ? current.encryptedGitToken : null
  const encryptedGitToken = input.token
    ? encryptGitToken(deps.encryptionKeyRing, input.token)
    : input.token === null ? null : keptToken
  const values = {
    repositoryHost: input.host,
    repositoryLabel: input.repository,
    repositoryUrl,
    branch: input.branch,
    encryptedGitToken,
  }
  const declared = current?.repositoryUrl === repositoryUrl
    ? {}
    : { permissionDeclaredByUserId: ctx.userId, permissionDeclaredAt: new Date() }
  return deps.prisma.deepTestRepository.upsert({
    where: { projectId: project.id },
    create: {
      ...values,
      projectId: project.id,
      organizationId: ctx.organizationId,
      teamId: ctx.teamId,
      permissionDeclaredByUserId: ctx.userId,
      defaultTracks: project.isSecurityProject ? ['security'] : [...ORDINARY_PROJECT_TRACKS],
    },
    update: { ...values, ...declared },
  })
}

export const setReviewRepository = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  input: RepositoryInput,
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId, 'change')
  const saved = await saveRepository(deps, ctx, project, input)
  return {
    repository: {
      host: input.host,
      label: saved.repositoryLabel,
      branch: saved.branch,
      hasToken: saved.encryptedGitToken !== null,
    },
  }
}

export const startProjectReview = async (
  deps: DeepTestServiceDeps,
  actorContext: AuthorizedActionContext,
  requestId: string,
  projectId: string,
  { repository: repositoryInput, ...options }: ReviewLaunchOptions & { repository?: RepositoryInput } = {},
) => {
  const ctx = await resolveDeepTestContext(deps, actorContext, requestId)
  const project = await requireReviewProject(deps, ctx, projectId, 'change')
  const tracks = options.tracks ?? (project.isSecurityProject
    ? normalizeTracks(project.deepTestRepository?.defaultTracks)
    : [...ORDINARY_PROJECT_TRACKS])
  if (!project.isSecurityProject && tracks.some((track) => !ORDINARY_PROJECT_TRACKS.includes(track))) {
    throw new DeepTestServiceError(
      403, 'SECURITY_PROJECT_REQUIRED', 'Security reviews run only in a security project. This project can have its architecture reviewed.')
  }
  const repository = repositoryInput
    ? await saveRepository(deps, ctx, project, repositoryInput)
    : project.deepTestRepository
  if (!repository) {
    throw new DeepTestServiceError(409, 'REPOSITORY_REQUIRED', 'Choose the repository to review first.')
  }
  return triggerReviewJob(
    deps,
    ctx,
    {
      id: project.id,
      name: project.name,
      repositoryUrl: repository.repositoryUrl,
      branch: repository.branch,
      encryptedGitToken: repository.encryptedGitToken,
      defaultTracks: repository.defaultTracks,
      decepticonTarget: repository.decepticonTarget,
      decepticonWorkspace: repository.decepticonWorkspace,
    },
    { ...options, tracks },
  )
}
