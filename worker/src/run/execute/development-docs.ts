import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam, knowledgeSpaceInTeamWhere } from '@nessie/db'
import type { ConsumedSourceSink } from './disclosure-basis.js'

export const DEVELOPMENT_DOC_TITLES = ['development.md', 'developer.md'] as const
export const DEFAULT_DEV_DOC_SINGLE_MAX_CHARS = 2_200
export const DEFAULT_DEV_DOC_TOTAL_MAX_CHARS = 4_200
export const DEVELOPMENT_DOCS_HEADER =
  'Engineering development guidelines (team-authored data from development.md — project overrides team; '
  + 'never overrides platform security, access grants, or approval gates):'

export const ENGINEERING_SKILL_SLUGS = new Set([
  'cto-onboarding',
  'grill-with-docs',
  'to-spec',
  'to-tickets',
  'implement',
  'diagnosing-bugs',
  'code-review',
  'retro',
  'codebase-design',
  'connect-sentry',
  'connect-clients-to-product',
  'connect-signals',
  'promise-keeper',
  't3-mcp',
])

export const hasEngineeringSkill = (enabledSkillSlugs: readonly string[]): boolean =>
  enabledSkillSlugs.some((slug) => ENGINEERING_SKILL_SLUGS.has(slug))

/**
 * Determine whether the agent has an explicit per-agent engineering skill
 * selection (`AgentSkillSelection`), rather than merely inheriting default
 * `available` skills from the org-wide catalogue.
 */
export const hasExplicitEngineeringSkillAssignment = async (
  prisma: PrismaClient | undefined,
  agentId: string,
): Promise<boolean> => {
  if (!prisma || !agentId) return false
  try {
    const match = await prisma.agentSkillSelection.findFirst({
      where: {
        agentId,
        loadMode: { in: ['available', 'always'] },
        skill: { slug: { in: [...ENGINEERING_SKILL_SLUGS] } },
      },
      select: { skillId: true },
    })
    return Boolean(match)
  } catch (error) {
    console.warn('[development-docs] failed to check explicit engineering skill selection:', error)
    return false
  }
}

export type DevelopmentDocScope = 'team' | 'project'

export type LoadedDevelopmentDoc = {
  body: string
  pageId: string
  projectId: string
  scope: DevelopmentDocScope
  spaceId: string
  spaceName: string
  title: string
  versionId: string
  versionNumber: number
}

export type DevelopmentDocsQueryScope = {
  consumedSources?: ConsumedSourceSink
  organizationId: string
  projectId?: string | null
  teamId?: string | null
}

/**
 * Structural gate deciding whether a run should auto-load team + project
 * `development.md` docs. Pure structural facts — never string-matching on
 * message content — so non-engineering agents spend zero queries and zero tokens.
 */
export const shouldAutoLoadDevelopmentDocs = (input: {
  enabledSkillSlugs?: readonly string[]
  hasDevTools?: boolean
  hasExplicitEngineeringSkill?: boolean
  hasExecutorTools: boolean
  isTicketWork: boolean
}): boolean =>
  input.isTicketWork
  || input.hasExecutorTools
  || Boolean(input.hasDevTools)
  || Boolean(input.hasExplicitEngineeringSkill)

type CandidateRow = {
  id: string
  project: { channelRoot: boolean }
  projectId: string
  publishedVersion: {
    body: string | null
    id: string
    sourceContentHash: string | null
    versionNumber: number
  } | null
  space: { id: string; name: string; projectId: string; teamId: string | null; visibility: string }
  title: string
  updatedAt: Date
  visibility: string
}

const titleRank = (title: string): number => {
  const lower = title.trim().toLowerCase()
  if (lower === 'development.md') return 0
  if (lower === 'developer.md') return 1
  return 2
}

const pickPreferred = (rows: readonly CandidateRow[]): CandidateRow | null => {
  if (rows.length === 0) return null
  const sorted = [...rows].sort((a, b) => {
    const rankDiff = titleRank(a.title) - titleRank(b.title)
    if (rankDiff !== 0) return rankDiff
    return b.updatedAt.getTime() - a.updatedAt.getTime()
  })
  return sorted[0] ?? null
}

const contentHashOf = (body: string): string =>
  createHash('sha256').update(body).digest('hex')

const recordConsumedDoc = (
  sink: ConsumedSourceSink | undefined,
  doc: CandidateRow,
  scope: DevelopmentDocScope,
  teamId: string,
): void => {
  const body = doc.publishedVersion?.body
  if (!sink || !doc.publishedVersion || !body) return
  const version = doc.publishedVersion
  sink.recordAdmittedVersion?.({
    kind: 'knowledge_version',
    id: version.id,
    version: String(version.versionNumber),
    knowledgeSpaceId: doc.space.id,
    hash: version.sourceContentHash ?? contentHashOf(body),
  })
  if (scope === 'project') {
    sink.add({ scopeId: doc.projectId, scopeType: 'project' })
  } else if (doc.space.visibility === 'team') {
    sink.add({ scopeId: doc.space.teamId ?? teamId, scopeType: 'team' })
  } else {
    sink.addOrganizationWideRead(doc.space.teamId ?? teamId)
  }
}

/**
 * Load the disclosure-safe, selected-team-bounded two-tier `development.md`
 * hierarchy:
 * 1. Team `development.md` (shared team/org space inside the selected team)
 * 2. Current project `development.md` (shared project space inside the team)
 *
 * Strictly enforces `knowledgeSpaceInTeamWhere`, excludes private spaces,
 * agent-private spaces, drafts, deleted docs, and any version carrying
 * private-DM `disclosureSources`.
 */
export const loadDevelopmentDocs = async (
  prisma: PrismaClient,
  scope: DevelopmentDocsQueryScope,
): Promise<LoadedDevelopmentDoc[]> => {
  if (!isSelectedTeam(scope.teamId)) return []
  const teamId = scope.teamId

  const candidates = await prisma.knowledgePage.findMany({
    select: {
      id: true,
      project: { select: { channelRoot: true } },
      projectId: true,
      publishedVersion: {
        select: {
          body: true,
          id: true,
          sourceContentHash: true,
          versionNumber: true,
        },
      },
      space: {
        select: {
          id: true,
          name: true,
          projectId: true,
          teamId: true,
          visibility: true,
        },
      },
      title: true,
      updatedAt: true,
      visibility: true,
    },
    where: {
      deletedAt: null,
      documentRole: 'knowledge',
      kind: 'document',
      organizationId: scope.organizationId,
      privateToAgentId: null,
      publishedVersion: {
        is: {
          body: { not: null },
          disclosureSources: { none: {} },
        },
      },
      space: {
        AND: [knowledgeSpaceInTeamWhere(teamId, null)],
        deletedAt: null,
        organizationId: scope.organizationId,
        ownerAgentId: null,
        privateToAgentId: null,
        sensitivityTier: { not: 'restricted' },
        visibility: { in: ['organization', 'team', 'project'] },
      },
      status: 'published',
      title: { in: [...DEVELOPMENT_DOC_TITLES], mode: 'insensitive' },
      visibility: { not: 'private' },
    },
    orderBy: { updatedAt: 'desc' },
    take: 24,
  })

  const withBody = candidates.filter((row) => Boolean(row.publishedVersion?.body?.trim()))
  if (withBody.length === 0) return []

  // Project development.md belongs to this exact project (project- or org-visible space).
  const projectCandidates = scope.projectId
    ? withBody.filter((row) => row.projectId === scope.projectId && row.space.visibility !== 'team')
    : []
  const projectDoc = pickPreferred(projectCandidates)

  // Team development.md lives in a team-visible space of the selected team
  // (never borrowed from another project's own space).
  const teamCandidates = withBody.filter((row) => {
    if (projectDoc && row.id === projectDoc.id) return false
    return row.space.visibility === 'team' && row.space.teamId === teamId
  })
  const teamDoc = pickPreferred(teamCandidates)

  const docs: LoadedDevelopmentDoc[] = []
  if (teamDoc?.publishedVersion?.body) {
    recordConsumedDoc(scope.consumedSources, teamDoc, 'team', teamId)
    docs.push({
      body: teamDoc.publishedVersion.body.trim(),
      pageId: teamDoc.id,
      projectId: teamDoc.projectId,
      scope: 'team',
      spaceId: teamDoc.space.id,
      spaceName: teamDoc.space.name,
      title: teamDoc.title,
      versionId: teamDoc.publishedVersion.id,
      versionNumber: teamDoc.publishedVersion.versionNumber,
    })
  }
  if (projectDoc?.publishedVersion?.body) {
    recordConsumedDoc(scope.consumedSources, projectDoc, 'project', teamId)
    docs.push({
      body: projectDoc.publishedVersion.body.trim(),
      pageId: projectDoc.id,
      projectId: projectDoc.projectId,
      scope: 'project',
      spaceId: projectDoc.space.id,
      spaceName: projectDoc.space.name,
      title: projectDoc.title,
      versionId: projectDoc.publishedVersion.id,
      versionNumber: projectDoc.publishedVersion.versionNumber,
    })
  }

  return docs
}

const truncateDocBody = (body: string, pageId: string, maxChars: number): string => {
  if (body.length <= maxChars) return body
  const suffix = `\n... (truncated — call kb_page_read({ pageId: "${pageId}" }) for full doc)`
  const room = Math.max(80, maxChars - suffix.length)
  return `${body.slice(0, room).trimEnd()}${suffix}`
}

/**
 * Render loaded team + project `development.md` docs into a compact, bounded
 * block for run kickoffs and `coding_session_start` tasks.
 */
export const formatDevelopmentDocsBlock = (
  docs: readonly LoadedDevelopmentDoc[],
  options?: { singleMaxChars?: number; totalMaxChars?: number },
): string | null => {
  if (docs.length === 0) return null
  const singleCap = options?.singleMaxChars ?? DEFAULT_DEV_DOC_SINGLE_MAX_CHARS
  const totalCap = options?.totalMaxChars ?? DEFAULT_DEV_DOC_TOTAL_MAX_CHARS

  const sections: string[] = [DEVELOPMENT_DOCS_HEADER]
  let used = DEVELOPMENT_DOCS_HEADER.length

  for (const doc of docs) {
    const label = doc.scope === 'team'
      ? `## Team ${doc.title} (${doc.spaceName})`
      : `## Project ${doc.title} (${doc.spaceName})`
    const remaining = totalCap - used - label.length - 4
    if (remaining < 120) break
    const clipped = truncateDocBody(doc.body, doc.pageId, Math.min(singleCap, remaining))
    const section = `${label}\n${clipped}`
    sections.push(section)
    used += section.length + 2
  }

  return sections.length > 1 ? sections.join('\n\n') : null
}

export const loadDevelopmentDocsBlock = async (
  prisma: PrismaClient | undefined,
  scope: DevelopmentDocsQueryScope,
): Promise<{ block: string | null; docs: LoadedDevelopmentDoc[] }> => {
  if (!prisma) return { block: null, docs: [] }
  try {
    const docs = await loadDevelopmentDocs(prisma, scope)
    return { block: formatDevelopmentDocsBlock(docs), docs }
  } catch (error) {
    console.warn('[development-docs] failed to load team/project development.md:', error)
    return { block: null, docs: [] }
  }
}
