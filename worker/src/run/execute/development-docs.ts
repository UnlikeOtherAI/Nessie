import type { PrismaClient } from '@prisma/client'
import type { ConsumedSourceSink } from './disclosure-basis.js'

export const DEVELOPMENT_DOC_TITLES = ['development.md', 'developer.md'] as const
export const DEFAULT_DEV_DOC_SINGLE_MAX_CHARS = 2_200
export const DEFAULT_DEV_DOC_TOTAL_MAX_CHARS = 4_200
export const DEVELOPMENT_DOCS_HEADER =
  'Engineering development guidelines (auto-loaded from team and project development.md — project overrides team):'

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

export type DevelopmentDocScope = 'team' | 'project'

export type LoadedDevelopmentDoc = {
  body: string
  pageId: string
  projectId: string
  scope: DevelopmentDocScope
  spaceName: string
  title: string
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
  enabledSkillSlugs: readonly string[]
  hasExecutorTools: boolean
  isTicketWork: boolean
}): boolean =>
  input.isTicketWork
  || input.hasExecutorTools
  || input.enabledSkillSlugs.some((slug) => ENGINEERING_SKILL_SLUGS.has(slug))

type CandidateRow = {
  id: string
  projectId: string
  publishedVersion: { body: string | null } | null
  space: { name: string; projectId: string; teamId: string | null; visibility: string }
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

/**
 * Load the disclosure-safe two-tier `development.md` hierarchy:
 * 1. Team/organisation `development.md` (org-visible or matching team-visible space)
 * 2. Current project `development.md` (shared project space)
 *
 * Strictly excludes private spaces, agent-private spaces, drafts, deleted docs,
 * and any version carrying private-DM `disclosureSources`.
 */
export const loadDevelopmentDocs = async (
  prisma: PrismaClient,
  scope: DevelopmentDocsQueryScope,
): Promise<LoadedDevelopmentDoc[]> => {
  if (!prisma?.knowledgePage?.findMany) return []

  const candidates = await prisma.knowledgePage.findMany({
    select: {
      id: true,
      projectId: true,
      publishedVersion: { select: { body: true } },
      space: {
        select: {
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
        deletedAt: null,
        organizationId: scope.organizationId,
        ownerAgentId: null,
        privateToAgentId: null,
        visibility: { in: ['organization', 'team', 'project'] },
      },
      status: 'published',
      title: { in: [...DEVELOPMENT_DOC_TITLES], mode: 'insensitive' },
    },
  })

  const withBody = candidates.filter((row) => Boolean(row.publishedVersion?.body?.trim()))
  if (withBody.length === 0) return []

  // 1. Project development.md: explicitly scoped to the current project.
  const projectCandidates = scope.projectId
    ? withBody.filter((row) =>
      row.projectId === scope.projectId
      && row.space.visibility === 'project'
      && row.visibility !== 'private')
    : []
  const projectDoc = pickPreferred(projectCandidates)

  // 2. Team/Org development.md: shared across the whole organisation (or matching team).
  const teamCandidates = withBody.filter((row) => {
    if (projectDoc && row.id === projectDoc.id) return false
    if (row.visibility === 'private') return false
    if (row.space.visibility === 'organization') return true
    if (row.space.visibility === 'team' && scope.teamId && row.space.teamId === scope.teamId) {
      return true
    }
    return false
  })
  const teamDoc = pickPreferred(teamCandidates)

  const docs: LoadedDevelopmentDoc[] = []
  if (teamDoc?.publishedVersion?.body) {
    docs.push({
      body: teamDoc.publishedVersion.body.trim(),
      pageId: teamDoc.id,
      projectId: teamDoc.projectId,
      scope: 'team',
      spaceName: teamDoc.space.name,
      title: teamDoc.title,
    })
  }
  if (projectDoc?.publishedVersion?.body) {
    docs.push({
      body: projectDoc.publishedVersion.body.trim(),
      pageId: projectDoc.id,
      projectId: projectDoc.projectId,
      scope: 'project',
      spaceName: projectDoc.space.name,
      title: projectDoc.title,
    })
    scope.consumedSources?.add({
      scopeId: projectDoc.projectId,
      scopeType: 'project',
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
  } catch {
    return { block: null, docs: [] }
  }
}
