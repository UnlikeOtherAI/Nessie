import {
  AT_REST_SECRET_PURPOSE,
  decryptWithKeyRing,
  encryptWithKeyRing,
  type DeepTestReviewTrack,
  type EncryptedParts,
  type EncryptionKeyRing,
} from '@nessie/runtime'

import {
  requireDeepTestClient,
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import { inferenceOptionFor, type DeepTestInferenceId } from './deeptest-inference.js'

/** The installed pack a deployment without review jobs runs for the first chosen track. */
const TRACK_PACK: Record<DeepTestReviewTrack, string> = {
  architecture: 'software-architecture', decepticon: 'software-security', security: 'software-security',
}
const VALID_TRACKS = new Set<DeepTestReviewTrack>(['security', 'decepticon', 'architecture'])

export const normalizeTracks = (raw: readonly string[] | null | undefined): DeepTestReviewTrack[] => {
  const valid = (raw ?? []).filter((t): t is DeepTestReviewTrack =>
    VALID_TRACKS.has(t as DeepTestReviewTrack),
  )
  return valid.length ? [...new Set(valid)] : ['security']
}

export const encryptGitToken = (ring: EncryptionKeyRing, token: string): string =>
  JSON.stringify(encryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.deepTestGitToken, token))

export const decryptGitToken = (ring: EncryptionKeyRing, payload: string | null): string | undefined => {
  if (!payload) return undefined
  const parts = JSON.parse(payload) as EncryptedParts
  return decryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.deepTestGitToken, parts).plaintext
}

export type ReviewLaunchOptions = {
  tracks?: DeepTestReviewTrack[]
  decepticon?: {
    target?: string
    workspace?: string
    instruction?: string
    approveRoe?: string
  }
  scope?: {
    changedSince?: string
  }
  inference?: DeepTestInferenceId
}

export const triggerReviewJob = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  project: {
    id: string
    name: string
    repositoryUrl: string
    branch: string
    encryptedGitToken: string | null
    defaultTracks?: string[]
    decepticonTarget?: string | null
    decepticonWorkspace?: string | null
  },
  options: ReviewLaunchOptions = {},
) => {
  const client = requireDeepTestClient(deps)
  const inferenceOption = await inferenceOptionFor(client, ctx.deepTestCall, options.inference ?? 'external')
  const rawToken = decryptGitToken(deps.encryptionKeyRing, project.encryptedGitToken)
  const credentialRef = rawToken
    ? (await client.storeSourceCredential(ctx.deepTestCall, rawToken)).credential_ref
    : undefined
  const tracks = normalizeTracks(options.tracks ?? project.defaultTracks)

  if (client.createJob) {
    const decepticonTarget = options.decepticon?.target ?? project.decepticonTarget ?? undefined
    const decepticonWorkspace = options.decepticon?.workspace ?? project.decepticonWorkspace ?? undefined
    const decepticonPayload = tracks.includes('decepticon')
      ? {
          ...(decepticonTarget ? { target: decepticonTarget } : {}),
          ...(decepticonWorkspace ? { workspace: decepticonWorkspace } : {}),
          ...(options.decepticon?.instruction ? { instruction: options.decepticon.instruction } : {}),
          ...(options.decepticon?.approveRoe ? { approve_roe: options.decepticon.approveRoe } : {}),
        }
      : undefined
    const job = await client.createJob(ctx.deepTestCall, {
      name: `${project.name} (${project.branch})`.slice(0, 200),
      source: {
        kind: 'git',
        url: project.repositoryUrl,
        ref: project.branch,
        ...(credentialRef ? { credential_ref: credentialRef } : {}),
      },
      tracks,
      ...(inferenceOption ? { inference_option: inferenceOption } : {}),
      ...(options.scope?.changedSince ? { scope: { changed_since: options.scope.changedSince } } : {}),
      ...(decepticonPayload && Object.keys(decepticonPayload).length
        ? { decepticon: decepticonPayload }
        : {}),
      autostart: true,
    })

    const primaryInvestigationId = job.tracks[0]?.investigation_id ?? job.id
    const trackInvestigations = Object.fromEntries(job.tracks.map((t) => [t.track, t.investigation_id]))

    await deps.prisma.$transaction(async (tx) => {
      await tx.deepTestReview.create({
        data: {
          projectId: project.id,
          organizationId: ctx.organizationId,
          investigationId: primaryInvestigationId,
          jobId: job.id,
          tracks,
          trackInvestigations,
          packName: tracks.join(','),
          branch: project.branch,
          commit: job.source.revision?.slice(0, 64) ?? null,
          state: job.status || 'preparing',
          startedByUserId: ctx.userId,
          startedAt: job.started_at ? new Date(job.started_at) : new Date(),
        },
      })
      await tx.deepTestRepository.update({
        where: { projectId: project.id },
        data: {
          latestInvestigationId: primaryInvestigationId,
          latestJobId: job.id,
          defaultTracks: tracks,
          ...(decepticonTarget ? { decepticonTarget } : {}),
          ...(decepticonWorkspace ? { decepticonWorkspace } : {}),
        },
      })
    })
    return {
      investigationId: primaryInvestigationId,
      jobId: job.id,
      tracks,
      status: job.status,
    }
  }

  // Fallback for legacy single-investigation clients
  const packs = await client.listPacks(ctx.deepTestCall).catch(() => [])
  const preferredPack = packs.find((p) => p.name === TRACK_PACK[tracks[0]!])?.name
  const pack = preferredPack
    ? ({ kind: 'installed', name: preferredPack } as const)
    : ({
        kind: 'topic',
        requirement: tracks[0] === 'architecture'
          ? `Review the architecture of ${project.name}`
          : `Perform a thorough security vulnerability review of ${project.name}`,
      } as const)

  const created = await client.createInvestigation(ctx.deepTestCall, {
    pack,
    source: {
      kind: 'git',
      url: project.repositoryUrl,
      ref: project.branch,
      ...(credentialRef ? { credential_ref: credentialRef } : {}),
    },
    mode: 'bounded',
    name: `${project.name} (${project.branch})`.slice(0, 200),
  })
  const started = await client.startInvestigation(ctx.deepTestCall, created.id).catch(() => created)

  await deps.prisma.$transaction(async (tx) => {
    await tx.deepTestReview.create({
      data: {
        projectId: project.id,
        organizationId: ctx.organizationId,
        investigationId: started.id,
        tracks,
        trackInvestigations: { [tracks[0]!]: started.id },
        packName: preferredPack ?? 'topic',
        branch: project.branch,
        commit: started.source?.revision?.slice(0, 64) ?? null,
        state: started.status || 'preparing',
        startedByUserId: ctx.userId,
        startedAt: started.started_at ? new Date(started.started_at) : new Date(),
      },
    })
    await tx.deepTestRepository.update({
      where: { projectId: project.id },
      data: { latestInvestigationId: started.id },
    })
  })
  return {
    investigationId: started.id,
    jobId: null,
    tracks,
    status: started.status,
  }
}
