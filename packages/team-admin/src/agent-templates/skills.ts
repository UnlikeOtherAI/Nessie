import type { Prisma, PrismaClient } from '@prisma/client'
import {
  draftPlatformSkillSnapshot,
  ensureInitialPlatformSkills,
  publishedPlatformSkillSnapshot,
} from '@nessie/knowledge'
import { detectSecrets } from '@nessie/schemas'
import {
  AGENT_PACKAGE_MAX_SKILLS,
  AgentPackageSkillSchema,
  agentPackageLead,
  type AgentPackage,
  type AgentPackageImportReport,
  type AgentPackageSkill,
} from '@nessie/schemas/agent-packages'

import { AgentPackageError } from './package-files.js'

/*
 * The skills an agent package brings (docs/standards/agent-templates.md →
 * "Skills"). A skill is the installation's, never a package's: a package
 * names its agents' skills by slug, a ZIP carries those skills' files beside
 * it, and an upload puts them into the skill library the way every other
 * import does (docs/standards/platform-skills.md): a new slug becomes an
 * unpublished draft with its own check and publishing still ahead, and a slug
 * already here is never changed.
 */

type Db = PrismaClient | Prisma.TransactionClient

/** Every skill a package's agents cannot work without: the lead's first, then each agent's below it. */
export const packageSkillSlugs = (pkg: AgentPackage): string[] => {
  const lead = agentPackageLead(pkg)
  const ordered = [lead, ...pkg.agents.filter((agent) => agent.id !== lead.id)]
  return [...new Set(ordered.flatMap((agent) => [
    ...(agent.skill ? [agent.skill] : []),
    ...(agent.pageSkills ?? []),
    ...(agent.skillPolicy?.selections ?? []).flatMap((row) => (row.loadMode === 'always' ? [row.slug] : [])),
  ]))]
}

/** Every skill a package's agents were set to use: the ones they need, then the ones they may reach for. */
export const packageCarriedSkillSlugs = (pkg: AgentPackage): string[] => [...new Set([
  ...packageSkillSlugs(pkg),
  ...pkg.agents.flatMap((agent) => (agent.skillPolicy?.selections ?? [])
    .flatMap((row) => (row.loadMode === 'available' ? [row.slug] : []))),
])]

/** The skill the lead reads at every start; null when it has none. */
export const packageLeadSkillSlug = (pkg: AgentPackage): string | null => {
  const lead = agentPackageLead(pkg)
  return lead.skill ?? lead.skillPolicy?.selections.find((row) => row.loadMode === 'always')?.slug ?? null
}

/**
 * One skill's files as this installation holds them: what is published, else,
 * for a reader who may see one, its draft. Null when it is not here, or when
 * only a draft is and the reader may not see drafts.
 */
const readLibrarySkill = async (db: Db, slug: string, drafts: boolean): Promise<AgentPackageSkill | null> => {
  const skill = await db.platformSkill.findUnique({ select: { id: true, publishedReleaseId: true }, where: { slug } })
  if (!skill) return null
  const release = skill.publishedReleaseId
    ? await db.platformSkillRelease.findFirst({ where: { id: skill.publishedReleaseId, revokedAt: null } })
    : null
  if (!release && !drafts) return null
  const snapshot = release
    ? await publishedPlatformSkillSnapshot(db, slug, release)
    : (await draftPlatformSkillSnapshot(db, skill.id)).snapshot
  const metadata = snapshot.metadata as { category: string; description: string; name: string }
  const parsed = AgentPackageSkillSchema.safeParse({
    category: metadata.category,
    description: metadata.description,
    documents: snapshot.documents.map(({ body, path }) => ({ body, path })),
    name: metadata.name,
    slug,
  })
  return parsed.success ? parsed.data : null
}

/**
 * The files of every skill a package's agents use, for the ZIP. A skill this
 * installation lacks is left out. A skill nobody has published is a platform
 * superuser's working copy: it goes only into a superuser's download
 * (`drafts`), never into a team member's.
 */
export const readPackageSkills = async (
  db: Db,
  pkg: AgentPackage,
  options: { drafts: boolean },
): Promise<AgentPackageSkill[]> => {
  const skills: AgentPackageSkill[] = []
  for (const slug of packageCarriedSkillSlugs(pkg).slice(0, AGENT_PACKAGE_MAX_SKILLS)) {
    const skill = await readLibrarySkill(db, slug, options.drafts)
    if (skill) skills.push(skill)
  }
  return skills
}

const sameFiles = (a: AgentPackageSkill, b: AgentPackageSkill): boolean => {
  const bodies = new Map(b.documents.map((document) => [document.path, document.body]))
  return a.documents.length === b.documents.length
    && a.documents.every((document) => bodies.get(document.path) === document.body)
}

/**
 * Puts a package's skills into the library. A skill that is new here becomes
 * an unpublished draft the superuser checks and publishes like any other; one
 * already here is left exactly as it is, whatever the package holds. Credential
 * material in a skill refuses the upload before anything is written.
 */
export const importPackageSkills = async (
  prisma: PrismaClient,
  actorId: string,
  skills: readonly AgentPackageSkill[],
): Promise<AgentPackageImportReport['skills']> => {
  if (skills.length > AGENT_PACKAGE_MAX_SKILLS) {
    throw new AgentPackageError([`A package holds at most ${AGENT_PACKAGE_MAX_SKILLS} skills.`])
  }
  const problems = skills.flatMap((skill) => [
    ...([skill.name, skill.description, skill.category].some((text) => detectSecrets(text).length > 0)
      ? [`The skill "${skill.slug}" holds credential material in its description. Remove it.`] : []),
    ...skill.documents.flatMap((document) => (detectSecrets(document.body).length > 0
      ? [`skills/${skill.slug}/${document.path} holds credential material. Remove it.`] : [])),
  ])
  if (problems.length > 0) throw new AgentPackageError(problems)

  const report: AgentPackageImportReport['skills'] = []
  for (const skill of skills) {
    const here = await readLibrarySkill(prisma, skill.slug, true)
    if (!here) {
      try {
        await ensureInitialPlatformSkills(prisma, [{
          category: skill.category, description: skill.description, documents: skill.documents, name: skill.name,
          slug: skill.slug,
        }], { actorId })
      } catch (error) {
        throw new AgentPackageError([
          `The skill "${skill.slug}" could not be added: ${error instanceof Error ? error.message : 'unknown reason'}.`,
        ])
      }
    }
    const row = await prisma.platformSkill.findUniqueOrThrow({ select: { id: true }, where: { slug: skill.slug } })
    report.push({
      name: here?.name ?? skill.name,
      skillId: row.id,
      slug: skill.slug,
      state: !here ? 'added' : sameFiles(here, skill) ? 'same' : 'kept',
    })
  }
  return report
}
