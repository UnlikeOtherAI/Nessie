import type { DeepTestInvestigation, DeepTestReviewTrack } from '@nessie/runtime'

import {
  optionalDeepTestClient,
  type DeepTestServiceDeps,
  type ResolvedDeepTestContext,
} from './deeptest-access.js'
import { reviewedBranch } from './deeptest-mapper.js'

const DEFAULT_PACK = 'software-security'

/** What a review started in DeepTest looks at, by the pack it runs. */
const PACK_TRACK: Readonly<Record<string, DeepTestReviewTrack>> = {
  'software-architecture': 'architecture',
  'system-architecture': 'architecture',
}

/**
 * How old a review nobody here started must be before it is taken in. Nessie writes its own
 * review down only once DeepTest has answered; a read in between would take its tracks in as
 * reviews of their own, and the review itself could then not be saved.
 */
const ADOPT_AFTER_MS = 5 * 60_000

export type SyncableProject = {
  id: string
  deepTestRepository: { repositoryUrl: string; repositoryLabel: string; branch: string } | null
  deepTestReviews: Array<{
    id: string
    investigationId: string
    trackInvestigations?: unknown
    branch: string
    commit: string | null
    startedAt: Date
    finishedAt: Date | null
    state: string
  }>
}

export const collectOwnedInvestigationIds = (
  reviews: Array<{ investigationId: string; trackInvestigations?: unknown }>,
): Set<string> => {
  const owned = new Set<string>()
  for (const row of reviews) {
    if (row.investigationId) owned.add(row.investigationId)
    if (row.trackInvestigations && typeof row.trackInvestigations === 'object') {
      for (const value of Object.values(row.trackInvestigations as Record<string, unknown>)) {
        if (typeof value === 'string' && value) owned.add(value)
      }
    }
  }
  return owned
}

export const canonicalRepoUrl = (host: 'git' | 'github' | 'gitlab', repository: string): string => {
  const trimmed = repository.trim()
  // An address is cloned as it was given; only an `owner/name` needs its host put in front.
  if (/^((https?|ssh):\/\/|git@)/i.test(trimmed)) return trimmed
  if (host === 'github') {
    return `https://github.com/${trimmed.replace(/^\/+/, '').replace(/\.git$/i, '')}.git`
  }
  if (host === 'gitlab') {
    return `https://gitlab.com/${trimmed.replace(/^\/+/, '').replace(/\.git$/i, '')}.git`
  }
  return trimmed
}

export const normalizeRepoKey = (value: string | null | undefined): string =>
  (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^[^/@]+@/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')

/**
 * DeepTest2's git connector sets `source.display_name` to the last two path
 * segments (e.g. `owner/repo` for GitHub/GitLab URLs or `host/repo` for single-segment URLs).
 */
export const repoShortKey = (value: string | null | undefined): string => {
  const normalized = normalizeRepoKey(value).replace(/:/g, '/')
  const parts = normalized.split('/').filter(Boolean)
  return parts.length >= 2 ? parts.slice(-2).join('/') : normalized
}

export const syncReviewSnapshot = async (
  deps: DeepTestServiceDeps,
  reviewId: string,
  prev: { state: string; commit: string | null; finishedAt: Date | null },
  inv: Pick<DeepTestInvestigation, 'status' | 'source' | 'finished_at' | 'completed_at'>,
): Promise<void> => {
  const nextState = inv.status || prev.state
  const nextCommit = inv.source?.revision?.slice(0, 64) ?? prev.commit
  const rawFinished = inv.finished_at ?? inv.completed_at ?? null
  const nextFinished = rawFinished ? new Date(rawFinished) : prev.finishedAt
  if (
    nextState === prev.state
    && nextCommit === prev.commit
    && nextFinished?.getTime() === prev.finishedAt?.getTime()
  ) return
  await deps.prisma.deepTestReview
    .update({
      where: { id: reviewId },
      data: { state: nextState, commit: nextCommit, finishedAt: nextFinished },
    })
    .catch(() => undefined)
}

export const adoptMatchingInvestigations = async (
  deps: DeepTestServiceDeps,
  ctx: ResolvedDeepTestContext,
  projects: SyncableProject[],
): Promise<void> => {
  const client = optionalDeepTestClient(deps)
  if (!client?.listInvestigations || projects.length === 0) return
  const remote = await client.listInvestigations(ctx.deepTestCall).catch(() => [])
  if (remote.length === 0) return

  const byExact = new Map<string, SyncableProject>()
  const byShort = new Map<string, SyncableProject | null>()
  const registerShort = (key: string, project: SyncableProject) => {
    if (!key) return
    const existing = byShort.get(key)
    if (existing === undefined) byShort.set(key, project)
    else if (existing !== project) byShort.set(key, null)
  }

  for (const project of projects) {
    if (!project.deepTestRepository) continue
    for (const candidate of [project.deepTestRepository.repositoryUrl, project.deepTestRepository.repositoryLabel]) {
      const exact = normalizeRepoKey(candidate)
      if (exact) byExact.set(exact, project)
      registerShort(repoShortKey(candidate), project)
    }
  }

  const settledBefore = Date.now() - ADOPT_AFTER_MS
  // A multi-track job runs one investigation per track; all of them are the one review it is.
  const owned = collectOwnedInvestigationIds(projects.flatMap((project) => project.deepTestReviews))
  if (typeof deps.prisma.deepTestReview.findMany === 'function') {
    // The whole organisation, not just these projects: a review started from another project of
    // the same repository belongs to the people in that project.
    const persisted = await deps.prisma.deepTestReview
      .findMany({
        where: { organizationId: ctx.organizationId },
        select: { investigationId: true, trackInvestigations: true },
      })
      .catch(() => null)
    if (!persisted) return
    for (const id of collectOwnedInvestigationIds(persisted)) owned.add(id)
  }

  for (const inv of remote) {
    const exactKey = normalizeRepoKey(inv.source?.display_name)
    const shortKey = repoShortKey(inv.source?.display_name)
    const matched = byExact.get(exactKey) ?? byShort.get(shortKey) ?? null
    if (!matched?.deepTestRepository) continue
    if (owned.has(inv.id)) continue
    if (inv.created_at && Date.parse(inv.created_at) > settledBefore) continue
    owned.add(inv.id)

    const startedAt = inv.started_at
      ? new Date(inv.started_at)
      : inv.created_at
        ? new Date(inv.created_at)
        : new Date()
    const finishedAt = inv.finished_at
      ? new Date(inv.finished_at)
      : inv.completed_at
        ? new Date(inv.completed_at)
        : null
    const branch = reviewedBranch(inv.source, matched.deepTestRepository.branch)
    const commit = inv.source?.revision?.slice(0, 64) ?? null
    const state = inv.status || 'preparing'
    const created = await deps.prisma.deepTestReview
      .create({
        data: {
          projectId: matched.id,
          organizationId: ctx.organizationId,
          investigationId: inv.id,
          packName: inv.pack?.name || DEFAULT_PACK,
          tracks: [PACK_TRACK[inv.pack?.name ?? ''] ?? 'security'],
          branch,
          commit,
          state,
          startedByUserId: ctx.userId,
          startedAt,
          finishedAt,
        },
      })
      .catch(() => null)
    if (created) {
      matched.deepTestReviews.unshift(created)
      matched.deepTestReviews.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    }
  }
}
