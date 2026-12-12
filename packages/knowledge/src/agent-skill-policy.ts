import { Prisma, type PrismaClient } from '@prisma/client'
import {
  AgentSkillPolicyRecordSchema, AgentSkillPolicyWriteSchema, UnavailableAgentSkillSelectionSchema,
    type AgentSkillPolicyInput,
  type AgentSkillPolicyRecord, type AuthorizedActionContext, type PublishedSkillSummary,
} from '@nessie/schemas'
import { assertAgentEditAuthority, isAgentAccessibleToActor, resolveAgentEditAuthority,
  resolveOriginalActorEntitlements } from '@nessie/runtime'
import { PlatformSkillError, listPlatformSkills, readPublishedPlatformSkill } from './platform-skill-read.js'
import { assertPlatformSkillReleaseReview } from './platform-skill-review.js'

type Db = PrismaClient | Prisma.TransactionClient
type Selection = AgentSkillPolicyInput['selections'][number]

/** Inheritance is visible even in selected-only; an explicit exclusion removes the default grant. */
export const composeAgentSkillPolicy = (input: {
  mode: AgentSkillPolicyRecord['mode']; revision: number; selections: Selection[];
  catalogue: PublishedSkillSummary[]; unavailable: { id: string; slug: string; name: string;
    defaultLoadMode?: 'available' | 'always' | null }[]; canEdit?: boolean;
  unavailableSelections?: AgentSkillPolicyInput['unavailableSelections'];
}): AgentSkillPolicyRecord => {
  const choices = new Map(input.selections.map(row => [row.skillId, row.loadMode]))
  const unresolved = input.unavailableSelections ?? []
  const resolvedExclusions = unresolved.filter(row => row.loadMode === 'excluded').flatMap(row => {
    const skill = [...input.catalogue, ...input.unavailable].find(skill => skill.slug === row.slug)
    return skill ? [{ slug: row.slug, skillId: skill.id }] : []
  })
  for (const row of resolvedExclusions) if (!choices.has(row.skillId)) choices.set(row.skillId, 'excluded')
  const effective: AgentSkillPolicyRecord['effective'] = input.catalogue.flatMap(skill => {
    const explicit = choices.get(skill.id)
    if (!explicit && !skill.defaultLoadMode && input.mode === 'selected_only') return []
    return [{ skillId: skill.id, name: skill.name, slug: skill.slug,
      loadMode: explicit ?? skill.defaultLoadMode ?? 'available', inherited: !explicit
        && Boolean(skill.defaultLoadMode),
      available: true, releaseId: skill.releaseId, defaultLoadMode: skill.defaultLoadMode,
      classification: skill.classification }]
  })
  for (const skill of input.unavailable) effective.push({ skillId: skill.id, name: skill.name, slug: skill.slug,
    loadMode: choices.get(skill.id) ?? skill.defaultLoadMode ?? 'available',
    inherited: !choices.has(skill.id) && Boolean(skill.defaultLoadMode), available: false, releaseId: null,
    defaultLoadMode: skill.defaultLoadMode ?? null, classification: null })
  return AgentSkillPolicyRecordSchema.parse({ mode: input.mode, revision: input.revision,
    selections: [...choices].map(([skillId, loadMode]) => ({ skillId, loadMode })),
    effective, canEdit: input.canEdit ?? false,
    unavailableSelections: unresolved.filter(row => !resolvedExclusions.some(choice => choice.slug === row.slug)) })
}

type StoredAgentSkillPolicy = {
  mode: string
  revision: number
  unavailableSelections: unknown
}

export const parseAgentSkillPolicy = (value: unknown): StoredAgentSkillPolicy | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  return {
    mode: typeof r.mode === 'string' ? r.mode : 'all_published',
    revision: typeof r.revision === 'number' ? r.revision : 0,
    unavailableSelections: Array.isArray(r.unavailableSelections) ? r.unavailableSelections : [],
  }
}

export const resolveAgentSkillPolicy = async (prisma: PrismaClient,
  agentId: string): Promise<AgentSkillPolicyRecord> => {
  const [agentRow, selections] = await Promise.all([
    prisma.agent.findUnique({ where: { id: agentId }, select: { skillPolicy: true } }),
    prisma.agentSkillSelection.findMany({ where: { agentId }, include: { skill: { select: { id: true,
      slug: true, releases: { orderBy: { createdAt: 'desc' }, take: 1, select: { name: true } } } } } }),
  ])
  const policy = parseAgentSkillPolicy(agentRow?.skillPolicy)
  const catalogue: PublishedSkillSummary[] = []
  let cursor: string | undefined
  do {
    const page = await listPlatformSkills(prisma, { cursor, limit: 50 }, true)
    catalogue.push(...page.data as PublishedSkillSummary[])
    cursor = page.meta.hasMore ? page.meta.nextCursor ?? undefined : undefined
  } while (cursor)
  const defaults = await prisma.platformSkill.findMany({
    where: { defaultLoadMode: { not: null }, releases: { some: {} } },
    select: { id: true, slug: true, defaultLoadMode: true,
      releases: { orderBy: { createdAt: 'desc' }, take: 1, select: { name: true } } } })
  const unavailable = new Map(selections.filter(row => !catalogue.some(skill => skill.id === row.skillId))
    .map(row => [row.skillId, { id: row.skill.id, slug: row.skill.slug,
      name: row.skill.releases[0]?.name ?? row.skill.slug,
      defaultLoadMode: null as 'always' | 'available' | null }]))
  for (const skill of defaults) if (!catalogue.some(row => row.id === skill.id)) unavailable.set(skill.id,
    { id: skill.id, slug: skill.slug, name: skill.releases[0]?.name ?? skill.slug,
      defaultLoadMode: skill.defaultLoadMode as 'always' | 'available' | null })
  return composeAgentSkillPolicy({ mode: policy?.mode === 'selected_only' ? 'selected_only' : 'all_published',
    revision: policy?.revision ?? 0,
    selections: selections.map(row => ({ skillId: row.skillId, loadMode: row.loadMode as Selection['loadMode'] })),
    catalogue,
    unavailable: [...unavailable.values()],
    unavailableSelections: UnavailableAgentSkillSelectionSchema.array().parse(policy?.unavailableSelections ?? []) })
}

/**
 * Selected-team read and live edit authority are reused; system agents have a read-only catalogue doorway.
 *
 * The actor's entitlements come from the request's original admitted authority, the way every other
 * per-agent read takes them. A UOA read rebuilt here from the session's identity fields carried no
 * assurance resolver, so in a UOA organisation it could never complete, read as a refusal, and every
 * Skills route answered "Agent not found" for an agent its own page had just loaded. A check that
 * cannot complete throws `AgentAccessUnavailableError` (503), never a 404.
 */
export const authorizeAgentSkillPolicy = async (db: Db, actor: AuthorizedActionContext, agentId: string,
  write = false) => {
  const agent = await db.agent.findUnique({ where: { id: agentId } })
  if (!agent) throw new PlatformSkillError(404, 'Agent not found')
  const live = await resolveOriginalActorEntitlements(db as PrismaClient, actor)
  const builtInVisible = agent.systemManaged && !agent.deletedAt && (agent.organizationId === null
    || agent.organizationId === actor.tenant.organizationId) && (!agent.teamId || agent.teamId === actor.tenant.teamId)
    && (agent.visibility !== 'private' || agent.ownerUserId === actor.actor.actorId)
  if (live.kind === 'denied' || (!builtInVisible
    && !await isAgentAccessibleToActor(db as PrismaClient, actor, agentId, live))) {
    throw new PlatformSkillError(404, 'Agent not found')
  }
  const editor = { organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity }
  if (write) await assertAgentEditAuthority(db, editor, agent, live)
  if (write && agent.executionMode === 'external_mcp') {
    throw new PlatformSkillError(409, 'Skills are not yet supported by this external agent connection')
  }
  return { agent, canEdit: agent.executionMode !== 'external_mcp'
    && (await resolveAgentEditAuthority(db, editor, agent, live)).canEdit }
}

export const getAgentSkillPolicy = async (prisma: PrismaClient, actor: AuthorizedActionContext, agentId: string) => {
  const { canEdit, agent } = await authorizeAgentSkillPolicy(prisma, actor, agentId)
  const policy = await resolveAgentSkillPolicy(prisma, agentId)
  const effective = policy.mode === 'all_published' ? policy.effective.filter(row => row.defaultLoadMode
    || policy.selections.some(choice => choice.skillId === row.skillId)) : policy.effective
  return { ...policy, effective, canEdit, supported: agent.executionMode !== 'external_mcp' }
}

export const saveAgentSkillPolicy = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, agentId: string, raw: unknown,
) => {
  const input = AgentSkillPolicyWriteSchema.parse(raw)
  await prisma.$transaction(async tx => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM agents WHERE id = ${agentId}::uuid FOR UPDATE`)
    const { agent } = await authorizeAgentSkillPolicy(tx, actor, agentId, true)
    const current = parseAgentSkillPolicy(agent.skillPolicy)
    if ((current?.revision ?? 0) !== input.revision) {
      throw new PlatformSkillError(409, 'Someone changed this since you opened it')
    }
    const existing = await tx.agentSkillSelection.findMany({ where: { agentId } })
    const skills = await tx.platformSkill.findMany({ where: { id: { in: input.selections.map(row => row.skillId) } },
      select: { id: true, slug: true, publishedReleaseId: true, defaultLoadMode: true,
        releases: { take: 1, select: { id: true } } } })
    for (const choice of input.selections) {
      const skill = skills.find(row => row.id === choice.skillId)
      const excludeWithdrawnDefault = skill?.defaultLoadMode && skill.releases.length > 0
        && choice.loadMode === 'excluded'
      if (!skill || (!skill.publishedReleaseId && !excludeWithdrawnDefault
        && !existing.some(row => row.skillId === choice.skillId))) {
        throw new PlatformSkillError(400, 'Choose a published skill')
      }
      // All-published offers every skill, so any one of them can be switched off;
      // a selected-only list leaves a skill out by not selecting it.
      if (choice.loadMode === 'excluded' && !skill.defaultLoadMode && input.mode === 'selected_only') {
        throw new PlatformSkillError(400, 'Only a platform default can be excluded from selected skills')
      }
    }
    const previouslyUnavailable = UnavailableAgentSkillSelectionSchema.array()
      .parse(current?.unavailableSelections ?? [])
    if (input.unavailableSelections.some(row =>
      !previouslyUnavailable.some(previous => previous.slug === row.slug))) {
      throw new PlatformSkillError(400, 'Unavailable skill choices can only be retained or removed')
    }
    const unavailableSelections = input.unavailableSelections.filter(row =>
      !skills.some(skill => skill.slug === row.slug))
    await tx.agent.update({
      where: { id: agentId },
      data: {
        skillPolicy: {
          mode: input.mode,
          revision: (current?.revision ?? 0) + 1,
          unavailableSelections,
          updatedAt: new Date().toISOString(),
        } as unknown as Prisma.InputJsonValue,
      },
    })
    await tx.agentSkillSelection.deleteMany({ where: { agentId } })
    // All-published needs no redundant available rows, except a default override.
    const selections = input.selections.filter(row => input.mode === 'selected_only' || row.loadMode !== 'available'
      || skills.find(skill => skill.id === row.skillId)?.defaultLoadMode)
    if (selections.length) await tx.agentSkillSelection.createMany({ data: selections.map(row => ({ agentId,
      ...row })) })
  })
  return getAgentSkillPolicy(prisma, actor, agentId)
}

/** Grants added after setup never widen an admitted run; restrictions are resolved on every read. */
export const assertAgentSkillAllowed = async (
  prisma: PrismaClient, agentId: string, skillId: string, admittedSkillIds?: readonly string[],
) => {
  if (admittedSkillIds && !admittedSkillIds.includes(skillId)) throw new PlatformSkillError(403,
    'Skill was not admitted to this run')
  const [agentRow, selection, skill] = await Promise.all([
    prisma.agent.findUnique({ where: { id: agentId }, select: { skillPolicy: true } }),
    prisma.agentSkillSelection.findUnique({ where: { agentId_skillId: { agentId, skillId } } }),
    prisma.platformSkill.findUnique({ where: { id: skillId } }),
  ])
  const policy = parseAgentSkillPolicy(agentRow?.skillPolicy)
  const excludedBySlug = UnavailableAgentSkillSelectionSchema.array().parse(policy?.unavailableSelections ?? [])
    .some(row => row.slug === skill?.slug && row.loadMode === 'excluded')
  const allowed = selection ? selection.loadMode !== 'excluded'
    : !excludedBySlug && (Boolean(skill?.defaultLoadMode) || policy?.mode !== 'selected_only')
  if (!allowed || !skill?.publishedReleaseId) {
    throw new PlatformSkillError(403, 'This agent cannot use this skill')
  }
  const release = await prisma.platformSkillRelease.findFirst({ where: { id: skill.publishedReleaseId,
    skillId, revokedAt: null } })
  if (!release) throw new PlatformSkillError(403, 'This agent cannot use this skill')
  await assertPlatformSkillReleaseReview(prisma, skill.slug, release)
}

export const listAgentPublishedSkills = async (
  prisma: PrismaClient, agentId: string, query: Parameters<typeof listPlatformSkills>[1],
    admittedSkillIds?: readonly string[],
  admittedSkillReleases?: Readonly<Record<string, string>>,
) => {
  const policy = await resolveAgentSkillPolicy(prisma, agentId)
  const ids = policy.effective.filter(row => row.available && row.loadMode !== 'excluded'
    && (!admittedSkillIds || admittedSkillIds.includes(row.skillId))).map(row => row.skillId)
  return listPlatformSkills(prisma, { ...query, allowedIds: ids, releasesBySkill: admittedSkillReleases }, true)
}

export const readAgentPublishedSkill = async (
  prisma: PrismaClient, agentId: string, raw: { skillId: string; releaseId?: string },
  admittedSkillIds?: readonly string[],
  admittedSkillReleases?: Readonly<Record<string, string>>,
) => {
  await assertAgentSkillAllowed(prisma, agentId, raw.skillId, admittedSkillIds)
  const frozen = admittedSkillReleases?.[raw.skillId]
  if (admittedSkillReleases && (!frozen || (raw.releaseId && raw.releaseId !== frozen))) {
    throw new PlatformSkillError(403, 'This skill release was not admitted to the run')
  }
  return readPublishedPlatformSkill(prisma, { ...raw, ...(frozen ? { releaseId: frozen } : {}) })
}

/**
 * Each always-loaded skill admits its whole `SKILL.md` and nothing else; the share counts roots only.
 * Linked pages stay listed in `references` for an on-demand read. A root that does not fit beside the
 * others is returned in `deferred`, for the run to name and read on demand; it never fails the run and
 * is never dropped silently.
 */
export const loadAgentAlwaysSkills = async (prisma: PrismaClient, agentId: string, maxCharacters: number, frozen?: {
  admittedSkillIds?: readonly string[]; always?: { skillId: string; releaseId: string }[];
}) => {
  const policy = await resolveAgentSkillPolicy(prisma, agentId)
  if (!frozen && policy.unavailableSelections.some(row => row.loadMode === 'always')) {
    throw new PlatformSkillError(409,
      'An always-loaded skill is no longer available. Repair this agent’s skill selection.')
  }
  const documents: Awaited<ReturnType<typeof readPublishedPlatformSkill>>[] = []
  const deferred: Array<{ skillId: string; releaseId: string; name: string }> = []
  let total = 0
  const required = frozen?.always ? frozen.always.map(receipt => {
    const effective = policy.effective.find(row => row.skillId === receipt.skillId)
    if (!effective || effective.loadMode === 'excluded' || !effective.available) {
      throw new PlatformSkillError(409, 'An always-loaded skill is no longer allowed for this agent')
    }
    return { ...effective, releaseId: receipt.releaseId }
  }) : policy.effective.filter(row => row.loadMode === 'always')
  for (const skill of required) {
    if (!skill.available) throw new PlatformSkillError(409,
      `Always-loaded skill “${skill.name}” is no longer available`)
    await assertAgentSkillAllowed(prisma, agentId, skill.skillId, frozen?.admittedSkillIds)
    const first = await readPublishedPlatformSkill(prisma, { skillId: skill.skillId, path: 'SKILL.md',
      releaseId: skill.releaseId, limit: 20_000 })
    let body = first.body, nextOffset = first.nextOffset
    while (nextOffset !== null) {
      const next = await readPublishedPlatformSkill(prisma, { skillId: skill.skillId, path: 'SKILL.md',
        releaseId: first.releaseId, versionId: first.versionId, offset: nextOffset, limit: 20_000 })
      body += next.body; nextOffset = next.nextOffset
    }
    if (total + body.length > maxCharacters) {
      deferred.push({ skillId: skill.skillId, releaseId: first.releaseId, name: skill.name })
      continue
    }
    total += body.length
    documents.push({ ...first, body, end: body.length, nextOffset: null })
  }
  return { policy, documents, deferred }
}
