import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { loadAgentAlwaysSkills, PlatformSkillError, resolveAgentSkillPolicy } from '@nessie/knowledge'
import type { AgentSkillPolicyRecord } from '@nessie/schemas'
import { readContextView, type StoredContextView } from './context-state-store.js'
import { contextSourceReceiptHash } from './context-source-receipt.js'
import type { RunContext } from './types.js'
import { RunSkillAdmissionError } from './run-skill-error.js'

const ReleaseSchema = z.object({ skillId: z.string().uuid(), releaseId: z.string().uuid() }).strict()
export const RunSkillPolicySnapshotSchema = z.object({
  availableIds: z.array(z.string().uuid()).max(2000),
  releases: z.array(ReleaseSchema).max(2000),
  always: z.array(ReleaseSchema).max(200),
}).strict()
type Snapshot = z.infer<typeof RunSkillPolicySnapshotSchema>

/** A delegate may use only the intersection of its own policy and its parent's admitted catalogue. */
export const buildRunSkillSnapshot = (policy: AgentSkillPolicyRecord, parent?: Snapshot): Snapshot => {
  if (policy.unavailableSelections.some(row => row.loadMode === 'always')
    || policy.effective.some(row => row.loadMode === 'always' && (!row.available || !row.releaseId)
      && (!row.inherited || !parent || parent.availableIds.includes(row.skillId)))) {
    throw new RunSkillAdmissionError('skill_unavailable')
  }
  if (parent && policy.effective.some(row => row.loadMode === 'always' && !row.inherited
    && !parent.availableIds.includes(row.skillId))) {
    throw new RunSkillAdmissionError('skill_parent_policy')
  }
  const allowed = policy.effective.filter(row => row.available && row.loadMode !== 'excluded'
    && row.releaseId && (!parent || parent.availableIds.includes(row.skillId)))
  const parentReleases = new Map(parent?.releases.map(row => [row.skillId, row.releaseId]))
  const releases = allowed.map(row => ({ skillId: row.skillId,
    releaseId: parent ? parentReleases.get(row.skillId)! : row.releaseId! }))
  return RunSkillPolicySnapshotSchema.parse({ availableIds: allowed.map(row => row.skillId), releases,
    always: releases.filter(row => allowed.find(skill => skill.skillId === row.skillId)?.loadMode === 'always') })
}

/** Freeze once before any checkpoint can restore skill context; recovery reuses the durable versions. */
export const admitRunSkills = async (
  prisma: PrismaClient, context: RunContext, tentativePredecessor?: StoredContextView,
): Promise<void> => {
  const row = await prisma.run.findUniqueOrThrow({ where: { id: context.run.id },
    select: { skillPolicySnapshot: true, delegationInvocationId: true } })
  let snapshot: Snapshot
  if (row.skillPolicySnapshot === null) {
    let parent: Snapshot | undefined
    if (row.delegationInvocationId) {
      const delegation = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: row.delegationInvocationId },
        select: { parentRun: { select: { skillPolicySnapshot: true } } } })
      // A legacy parent has no proved admission. Absence cannot grant the whole catalogue to its delegate.
      parent = delegation.parentRun.skillPolicySnapshot === null
        ? { availableIds: [], releases: [], always: [] }
        : RunSkillPolicySnapshotSchema.parse(delegation.parentRun.skillPolicySnapshot)
    }
    const candidate = buildRunSkillSnapshot(await resolveAgentSkillPolicy(prisma, context.agent.id), parent)
    await prisma.run.updateMany({ where: { id: context.run.id, skillPolicySnapshot: { equals: Prisma.DbNull } },
      data: { skillPolicySnapshot: candidate } })
    const winner = await prisma.run.findUniqueOrThrow({ where: { id: context.run.id },
      select: { skillPolicySnapshot: true } })
    snapshot = RunSkillPolicySnapshotSchema.parse(winner.skillPolicySnapshot)
  } else snapshot = RunSkillPolicySnapshotSchema.parse(row.skillPolicySnapshot)
  // A continuation can cite an earlier catalogue entry even after a new release.
  // Its six-field hash binds both IDs. This grants no page or tool access and
  // must never replace the new run's reader pins or flow into a fresh reply.
  const prior = tentativePredecessor ?? (context.run.continuationOfRunId
    ? await readContextView(prisma, context.run.continuationOfRunId) : null)
  context.retainedSkillMetadataHashes = new Set(prior?.sourceReceipts.flatMap(receipt =>
    receipt.source.version === '1' && receipt.source.hash === contextSourceReceiptHash(receipt)
      ? receipt.versions.filter(v => v.kind === 'platform_skill_release').map(v => v.hash) : []))
  context.admittedSkillIds = snapshot.availableIds
  context.admittedSkillReleases = Object.fromEntries(snapshot.releases.map(row => [row.skillId, row.releaseId]))
}

/**
 * The roots share a quarter of the model's estimated input window, sized from the real window and
 * nothing else. A root that does not fit is named for an on-demand read instead; it never fails the run.
 */
export const loadRunAlwaysSkills = async (prisma: PrismaClient, context: RunContext): Promise<void> => {
  const row = await prisma.run.findUniqueOrThrow({ where: { id: context.run.id },
    select: { skillPolicySnapshot: true } })
  const snapshot = RunSkillPolicySnapshotSchema.parse(row.skillPolicySnapshot)
  const inputTokens = (context.run.modelContextWindowTokens ?? 32_000) - (context.run.modelMaxOutputTokens ?? 8_000)
  // About four characters a token, so this many characters is a quarter of the input window.
  const maxCharacters = Math.max(0, Math.floor(inputTokens))
  const loaded = await loadAgentAlwaysSkills(prisma, context.agent.id, maxCharacters,
    { admittedSkillIds: snapshot.availableIds, always: snapshot.always }).catch(error => {
    if (!(error instanceof PlatformSkillError)) throw error
    throw new RunSkillAdmissionError('skill_unavailable', { cause: error })
  })
  context.alwaysSkillDocuments = loaded.documents
  context.deferredAlwaysSkills = loaded.deferred.map(({ skillId, releaseId }) => ({ skillId, releaseId }))
  if (loaded.deferred.length) {
    console.warn(`[worker] run ${context.run.id}: ${loaded.deferred.length} always-loaded skill(s) did not fit `
      + 'its window and are named for an on-demand read')
  }
  for (const document of loaded.documents) context.consumedSources.recordAdmittedVersion?.({
    kind: 'platform_skill_version', id: document.versionId, version: document.releaseId, hash: document.contentHash,
  })
}
