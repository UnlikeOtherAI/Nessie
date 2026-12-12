import { randomUUID } from 'node:crypto'
import { Prisma, type AgentTemplate, type PrismaClient } from '@prisma/client'
import { CatalogContentReviewError, type FileService } from '@nessie/runtime'
import { type AuthorizedActionContext } from '@nessie/schemas'
import {
  AgentPackageSchema,
  agentPackageLead,
  type AgentPackage,
  type AgentPackageImportReport,
  type AgentPackageSkill,
  type AgentTemplateDetail,
  type AgentTemplateSummary,
  type AgentTemplatesResponse,
  type SaveAgentTemplateBody,
} from '@nessie/schemas/agent-packages'

import { enqueuePortraitDraws, portraitBillingOf } from '../agent-portrait-redraw.js'
import { isAgentStoreReviewer } from '../agent-store/authority.js'
import { builtInAgentPackages, findBuiltInAgentPackage } from './built-in.js'
import { parseAgentTemplateReleases, publishedReleaseOf, readStoredAgentPackage } from './catalogue.js'
import { readPackageCheck, requestPackageCheck, requireCleanPackageCheck } from './check.js'
import { AgentTemplateError } from './errors.js'
import { AgentPackageError } from './package-files.js'
import {
  listTemplatePortraits,
  missingTemplatePortraitTargets,
  openTemplatePortrait,
  packagePortraitProblems,
  readTemplatePortraits,
  storeTemplatePortraits,
  type PackagePortrait,
} from './portraits.js'
import { agentPackageDigest } from './review.js'
import { importPackageSkills, packageCarriedSkillSlugs, packageSkillSlugs, readPackageSkills } from './skills.js'

/*
 * A platform superuser's work on the templates Nessie offers
 * (docs/standards/agent-templates.md). Every function here re-reads
 * `User.superAdmin`, writes one working copy per key under its revision, and
 * publishes only the exact content a clean safety check was made of. What a
 * team is offered is `catalogue.ts`'s; nothing here is read by a hire.
 */

/** A package as its ZIP carries it: the package, and the skill files and pictures beside it. */
export type AgentPackageArchive = {
  package: AgentPackage
  portraits: PackagePortrait[]
  skills: AgentPackageSkill[]
}

export type AgentTemplateArchiveDeps = { files: FileService }

type Db = PrismaClient | Prisma.TransactionClient
type Row = AgentTemplate

const SUBJECT = 'agent_template'

const requireSuperuser = async (db: Db, actor: AuthorizedActionContext): Promise<void> => {
  if (!await isAgentStoreReviewer(db, actor)) {
    throw new AgentTemplateError('SUPERUSER_REQUIRED', 'Only a platform super user can work on agent templates.')
  }
}

const notFound = () => new AgentTemplateError('AGENT_TEMPLATE_NOT_FOUND', 'There is no such agent template.')
const changed = () => new AgentTemplateError('AGENT_TEMPLATE_CHANGED',
  'Somebody changed this template since you opened it. Reload it and make your change again.')

const audit = (tx: Prisma.TransactionClient, actor: AuthorizedActionContext, templateId: string, action: string,
  details: Prisma.InputJsonObject = {}) => tx.catalogCurationAudit.create({
  data: { action, actorId: actor.actor.actorId, details, subjectId: templateId, subjectKind: SUBJECT },
})

/** Takes the template's row lock, so two writes of one key happen one after the other. */
const lockTemplate = async (tx: Prisma.TransactionClient, key: string): Promise<Row | null> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM agent_templates WHERE key = ${key} FOR UPDATE`)
  return tx.agentTemplate.findUnique({ where: { key } })
}

const draftOf = (row: Row): AgentPackage => {
  const draft = readStoredAgentPackage(row.draft)
  if (!draft) {
    throw new AgentTemplateError('AGENT_TEMPLATE_INVALID',
      'This template was saved by another version of Nessie and can no longer be read. Upload it again.')
  }
  return draft
}

const liveOf = (row: Row | null, builtIn: AgentPackage | null): AgentPackage | null => {
  const published = publishedReleaseOf(row)
  return (published ? readStoredAgentPackage(published.package) : null) ?? builtIn
}

const summaryOf = (row: Row | null, builtIn: AgentPackage | null): AgentTemplateSummary => {
  const draft = row ? draftOf(row) : builtIn as AgentPackage
  const live = liveOf(row, builtIn)
  return {
    agentCount: draft.agents.length,
    hasUnpublishedChanges: row !== null && (live === null || agentPackageDigest(draft) !== agentPackageDigest(live)),
    interface: draft.interface,
    key: draft.key,
    live: publishedReleaseOf(row) ? 'published' : builtIn ? 'shipped' : 'none',
    name: agentPackageLead(draft).name,
    origin: !row ? 'built_in' : builtIn ? 'changed' : 'added',
    placement: draft.placement,
    summary: draft.summary,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  }
}

/** `GET /api/agent-templates`: the built-ins in shelf order, then what was added here. */
export const listAgentTemplates = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
): Promise<AgentTemplatesResponse> => {
  await requireSuperuser(prisma, actor)
  const rows = await prisma.agentTemplate.findMany({
    orderBy: { createdAt: 'asc' },
  })
  const byKey = new Map(rows.map((row) => [row.key, row]))
  const builtIns = builtInAgentPackages()
  const builtInKeys = new Set(builtIns.map((pkg) => pkg.key))
  return {
    templates: [
      ...builtIns.map((pkg) => summaryOf(byKey.get(pkg.key) ?? null, pkg)),
      ...rows.filter((row) => !builtInKeys.has(row.key)).map((row) => summaryOf(row, null)),
    ],
  }
}

/** Each skill the working copy names, and whether a hire could read it today. */
const skillsOf = async (db: Db, draft: AgentPackage): Promise<AgentTemplateDetail['skills']> => {
  const slugs = packageCarriedSkillSlugs(draft)
  const required = new Set(packageSkillSlugs(draft))
  if (slugs.length === 0) return []
  const skills = await db.platformSkill.findMany({
    select: { id: true, publishedReleaseId: true, slug: true }, where: { slug: { in: slugs } },
  })
  const releaseIds = skills.flatMap((skill) => (skill.publishedReleaseId ? [skill.publishedReleaseId] : []))
  const live = new Set((releaseIds.length === 0 ? [] : await db.platformSkillRelease.findMany({
    select: { id: true }, where: { id: { in: releaseIds }, revokedAt: null },
  })).map((release) => release.id))
  return slugs.map((slug) => {
    const skill = skills.find((row) => row.slug === slug)
    return {
      published: Boolean(skill?.publishedReleaseId && live.has(skill.publishedReleaseId)),
      required: required.has(slug),
      skillId: skill?.id ?? null,
      slug,
    }
  })
}

const detailOf = async (db: Db, key: string): Promise<AgentTemplateDetail> => {
  const row = await db.agentTemplate.findUnique({ where: { key } })
  const builtIn = findBuiltInAgentPackage(key)
  if (!row && !builtIn) throw notFound()
  const summary = summaryOf(row, builtIn)
  const draft = row ? draftOf(row) : builtIn as AgentPackage
  const published = publishedReleaseOf(row)
  return {
    check: row ? await readPackageCheck(db, row.id, draft) : null,
    draft,
    hasBuiltIn: builtIn !== null,
    hasUnpublishedChanges: summary.hasUnpublishedChanges,
    key,
    live: summary.live,
    livePackage: liveOf(row, builtIn),
    origin: summary.origin,
    portraits: row ? await listTemplatePortraits(db, key, row.id) : [],
    publishedAt: published ? new Date(published.publishedAt).toISOString() : null,
    publishedNumber: published?.number ?? null,
    revision: row?.revision ?? 0,
    skills: await skillsOf(db, draft),
    updatedAt: row?.updatedAt.toISOString() ?? null,
  }
}

/** `GET /api/agent-templates/:key`. */
export const readAgentTemplate = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  key: string,
): Promise<AgentTemplateDetail> => {
  await requireSuperuser(prisma, actor)
  return detailOf(prisma, key)
}

/** A built-in's key keeps its place: its hires are marked in the column that place reads. */
const assertWritable = (key: string, pkg: AgentPackage): void => {
  if (pkg.key !== key) {
    throw new AgentTemplateError('AGENT_TEMPLATE_INVALID', 'The package is for another template.',
      [`This template's key is "${key}"; the package says "${pkg.key}".`])
  }
  const builtIn = findBuiltInAgentPackage(key)
  if (builtIn && builtIn.placement !== pkg.placement) {
    throw new AgentTemplateError('AGENT_TEMPLATE_INVALID', 'A built-in template keeps where it is offered.', [
      builtIn.placement === 'store'
        ? 'This agent is hired from the store and cannot become a ready-made sub-agent.'
        : 'This is a ready-made sub-agent and cannot become an agent hired from the store.',
    ])
  }
}

const writeDraft = async (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  key: string,
  pkg: AgentPackage,
  expectedRevision: number | null,
): Promise<Row> => {
  assertWritable(key, pkg)
  const row = await lockTemplate(tx, key)
  const userId = actor.actor.actorId
  if (!row) {
    if (expectedRevision !== null && expectedRevision !== 0) throw changed()
    try {
      return await tx.agentTemplate.create({
        data: { createdBy: userId, draft: pkg as Prisma.InputJsonValue, key, updatedBy: userId },
      })
    } catch (error) {
      // Two first saves of one key at once: the second meets the unique key.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw changed()
      throw error
    }
  }
  if (expectedRevision !== null && row.revision !== expectedRevision) throw changed()
  return tx.agentTemplate.update({
    data: { draft: pkg as Prisma.InputJsonValue, revision: { increment: 1 }, updatedBy: userId },
    where: { id: row.id },
  })
}

/** `PUT /api/agent-templates/:key`: the working copy, under the revision it was read at. */
export const saveAgentTemplate = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  key: string,
  body: SaveAgentTemplateBody,
): Promise<AgentTemplateDetail> => {
  await requireSuperuser(prisma, actor)
  await prisma.$transaction(async (tx) => {
    const row = await writeDraft(tx, actor, key, AgentPackageSchema.parse(body.package), body.revision)
    await audit(tx, actor, row.id, 'agent_template.saved', { revision: row.revision })
  })
  return detailOf(prisma, key)
}

const asTemplateError = (error: unknown): unknown => error instanceof CatalogContentReviewError
  ? new AgentTemplateError(error.status === 403 ? 'SUPERUSER_REQUIRED'
    : error.status === 409 ? 'AGENT_TEMPLATE_NOT_CHECKED' : 'AGENT_TEMPLATE_INVALID', error.message)
  : error

/**
 * An uploaded or sent package becomes its key's working copy, and its safety
 * check starts in the same transaction: nothing imported waits unchecked. It
 * replaces the working copy, never what teams are offered. The skills it
 * brings go into the skill library first, as drafts where they are new, and
 * its pictures are kept for the template afterwards: neither is part of the
 * working copy, and a refused package leaves neither behind half-read.
 */
export const importAgentTemplate = async (
  prisma: PrismaClient,
  deps: AgentTemplateArchiveDeps,
  actor: AuthorizedActionContext,
  input: { package: AgentPackage; portraits?: readonly PackagePortrait[]; skills?: readonly AgentPackageSkill[] },
): Promise<{ detail: AgentTemplateDetail; report: AgentPackageImportReport }> => {
  await requireSuperuser(prisma, actor)
  const pkg = AgentPackageSchema.parse(input.package)
  assertWritable(pkg.key, pkg)
  const portraits = input.portraits ?? []
  const pictureProblems = packagePortraitProblems(pkg, portraits)
  if (pictureProblems.length > 0) throw new AgentPackageError(pictureProblems)
  const skills = await importPackageSkills(prisma, actor.actor.actorId, input.skills ?? [])
  let templateId = ''
  try {
    await prisma.$transaction(async (tx) => {
      const row = await writeDraft(tx, actor, pkg.key, pkg, null)
      templateId = row.id
      await audit(tx, actor, row.id, 'agent_template.imported', {
        portraits: portraits.length, revision: row.revision,
        skills: skills.filter((skill) => skill.state === 'added').map((skill) => skill.slug),
      })
      await requestPackageCheck(tx, actor, row.id, pkg)
    })
  } catch (error) {
    throw asTemplateError(error)
  }
  const stored = await storeTemplatePortraits(prisma, deps.files, actor, templateId, pkg, portraits)
  return { detail: await detailOf(prisma, pkg.key), report: { portraits: stored, skills } }
}

/** `POST /api/agent-templates/:key/check`: asks for the safety check of the working copy as it stands. */
export const checkAgentTemplate = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  key: string,
  revision: number,
): Promise<AgentTemplateDetail> => {
  await requireSuperuser(prisma, actor)
  try {
    await prisma.$transaction(async (tx) => {
      const row = await lockTemplate(tx, key)
      if (!row) throw notFound()
      if (row.revision !== revision) throw changed()
      await requestPackageCheck(tx, actor, row.id, draftOf(row))
    })
  } catch (error) {
    throw asTemplateError(error)
  }
  return detailOf(prisma, key)
}

/**
 * `POST /api/agent-templates/:key/publish`: teams are offered the working
 * copy from now on. Only content whose check came back clean is published,
 * and the check is read again inside this transaction, so an edit made after
 * the check cannot ride on it.
 */
export const publishAgentTemplate = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  key: string,
  revision: number,
): Promise<AgentTemplateDetail> => {
  await requireSuperuser(prisma, actor)
  try {
    await prisma.$transaction(async (tx) => {
      const row = await lockTemplate(tx, key)
      if (!row) throw notFound()
      if (row.revision !== revision) throw changed()
      const draft = draftOf(row)
      const review = await requireCleanPackageCheck(tx, row.id, draft)
      const existingReleases = parseAgentTemplateReleases(row.releases)
      const lastNumber = existingReleases.reduce((max, item) => Math.max(max, item.number), 0)
      const release = {
        id: randomUUID(),
        digest: agentPackageDigest(draft),
        number: lastNumber + 1,
        package: draft as Prisma.InputJsonValue,
        publishedBy: actor.actor.actorId,
        reviewId: review.reviewId,
        publishedAt: new Date().toISOString(),
      }
      await tx.agentTemplate.update({
        data: {
          publishedReleaseId: release.id,
          releases: [...existingReleases, release] as unknown as Prisma.InputJsonValue,
        },
        where: { id: row.id },
      })
      // A shop agent has a picture in every house style: the missing ones are drawn now, once, and paid by
      // the publishing superuser's team. Without a selected team there is nobody to bill, so none is drawn.
      const billing = portraitBillingOf(actor)
      const drawings = billing ? await missingTemplatePortraitTargets(tx, row.id, draft) : []
      if (billing && drawings.length > 0) {
        await enqueuePortraitDraws(tx, { billing, requestId: actor.actionContext.requestId, targets: drawings })
      }
      await audit(tx, actor, row.id, 'agent_template.published', {
        digest: release.digest, number: release.number, portraitsToDraw: drawings.length,
      })
    })
  } catch (error) {
    throw asTemplateError(error)
  }
  return detailOf(prisma, key)
}

/**
 * `POST /api/agent-templates/:key/withdraw`: teams stop being offered the
 * version published here. A built-in is offered as it ships again; a template
 * that exists only here is offered to nobody. The working copy and its
 * history stay. Agents already hired are untouched.
 */
export const withdrawAgentTemplate = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  key: string,
): Promise<AgentTemplateDetail> => {
  await requireSuperuser(prisma, actor)
  await prisma.$transaction(async (tx) => {
    const row = await lockTemplate(tx, key)
    if (!row) throw notFound()
    if (!row.publishedReleaseId) return
    const published = publishedReleaseOf(row)
    await tx.agentTemplate.update({ data: { publishedReleaseId: null }, where: { id: row.id } })
    await audit(tx, actor, row.id, 'agent_template.withdrawn', { number: published?.number ?? null })
  })
  return detailOf(prisma, key)
}

/**
 * `DELETE /api/agent-templates/:key`: discards the working copy and its
 * history. Refused while a version is published, so what teams are offered
 * never disappears by accident: withdraw it first. A built-in is left as it
 * ships; a template that exists only here is gone.
 */
export const discardAgentTemplate = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  key: string,
): Promise<{ key: string; remains: boolean }> => {
  await requireSuperuser(prisma, actor)
  await prisma.$transaction(async (tx) => {
    const row = await lockTemplate(tx, key)
    if (!row) throw notFound()
    if (row.publishedReleaseId) {
      throw new AgentTemplateError('AGENT_TEMPLATE_PUBLISHED',
        'Teams are offered a version of this template. Stop offering it before discarding it.')
    }
    await audit(tx, actor, row.id, 'agent_template.discarded', { key })
    await tx.agentTemplate.delete({ where: { id: row.id } })
  })
  return { key, remains: findBuiltInAgentPackage(key) !== null }
}

/** `GET /api/agent-templates/:key/portraits/:memberId/:style`: one of a template's pictures. */
export const readAgentTemplatePortrait = async (
  prisma: PrismaClient,
  deps: AgentTemplateArchiveDeps,
  actor: AuthorizedActionContext,
  input: { key: string; memberId: string; style: string },
) => {
  await requireSuperuser(prisma, actor)
  return openTemplatePortrait(prisma, deps.files, input)
}

/**
 * The package to download: the working copy, or the definition that ships
 * when nothing is stored here, with the files of the skills its agents use
 * and the pictures that came with it.
 */
export const exportAgentTemplate = async (
  prisma: PrismaClient,
  deps: AgentTemplateArchiveDeps,
  actor: AuthorizedActionContext,
  key: string,
): Promise<AgentPackageArchive> => {
  const pkg = (await readAgentTemplate(prisma, actor, key)).draft
  const row = await prisma.agentTemplate.findUnique({ select: { id: true }, where: { key } })
  return {
    package: pkg,
    portraits: row ? await readTemplatePortraits(prisma, deps.files, row.id, pkg) : [],
    skills: await readPackageSkills(prisma, pkg, { drafts: true }),
  }
}
