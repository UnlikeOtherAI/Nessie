import { canUseTeamSection } from '@nessie/db'
import { checkPlatformSkill, draftPlatformSkillSnapshot, getPlatformSkillReview, PlatformSkillError,
  publishPlatformSkill, updatePlatformSkillPage } from '@nessie/knowledge'
import { CatalogContentReviewError } from '@nessie/runtime'
import { CreatePlatformSkillSchema, CreatePlatformSkillPageSchema } from '@nessie/schemas'
import type { AgentAccessScope, Prisma } from '@prisma/client'
import { z } from 'zod'
import { lockPairedApprovalActor, PairedApprovalAuthorityError } from '../../services/mcp-agent/approval-authority.js'
import { recheckAgentTeamAccess } from '../../services/mcp-agent/agent-write-access.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const get = 'nessie_platform_skill_get'
const edit = 'nessie_platform_skill_write'
const publish = 'nessie_platform_skill_publish'
export const skillApprovalScopes: [string, AgentAccessScope[]][] = [
  [get, ['approvals_read', 'agents_read']], [edit, ['approvals_write', 'agents_write']],
  [publish, ['approvals_write', 'agents_write']],
]

const uuid = z.string().uuid()
const revision = z.number().int().nonnegative()
const read = z.object({ slug: CreatePlatformSkillSchema.shape.slug, path: z.string().min(1).max(500).optional(),
  offset: z.number().int().min(0).max(200_000).optional(), expectedRevision: revision.optional() }).strict()
const write = z.object({ skillId: uuid, revision, change: z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), pageId: uuid, pageRevision: revision,
    body: CreatePlatformSkillPageSchema.shape.body.unwrap(),
    changeComment: CreatePlatformSkillPageSchema.shape.changeComment }).strict(),
  z.object({ action: z.literal('check') }).strict(),
]) }).strict()
const decision = z.object({ skillId: uuid, revision, digest: z.string().regex(/^[0-9a-f]{64}$/),
  reviewId: uuid, publishedReleaseId: uuid.nullable() }).strict()

type Tx = Prisma.TransactionClient
const deny = () => new PlatformSkillError(403, 'Platform superuser access in Admin is required.')

// Called from the paired approval gateway after fresh admission. A team admin
// never inherits the platform role. Serialize writes with credential withdrawal.
const admit = (context: McpToolContext, changing: boolean) => async (tx: Tx) => {
  const actor = changing ? await lockPairedApprovalActor(tx, context.actorContext, 'agents_write')
    : await recheckAgentTeamAccess(tx, context.actorContext, 'agents_read', 'approvals_read')
  if (!actor || actor.actor.actorType !== 'user' || actor.actor.actorId !== context.actorContext.actor.actorId
    || !await canUseTeamSection(tx, actor, 'admin')) throw deny()
  const operator = await tx.user.findUnique({ where: { id: actor.actor.actorId }, select: { superAdmin: true } })
  if (!operator?.superAdmin) throw deny()
}

async function readSkill(context: McpToolContext, raw: Record<string, unknown>) {
  const input = read.parse(raw)
  return context.prisma.$transaction(async tx => {
    await admit(context, false)(tx)
    const row = await tx.platformSkill.findUnique({ where: { slug: input.slug }, select: { id: true } })
    if (!row) throw new PlatformSkillError(404, 'Skill not found.')
    const { skill, pages } = await draftPlatformSkillSnapshot(tx, row.id)
    if ((input.offset && input.expectedRevision === undefined)
      || input.expectedRevision !== undefined && input.expectedRevision !== skill.revision) {
      throw new PlatformSkillError(409, 'Read the current revision before continuing.')
    }
    const status = await getPlatformSkillReview(tx, row.id)
    const page = pages.find(p => p.path === (input.path ?? 'SKILL.md'))
    if (!page && input.path) throw new PlatformSkillError(404, 'Skill document not found.')
    const body = page?.versions[0]?.body ?? ''
    const start = input.offset ?? 0
    const end = start + 12_000
    return { skillId: row.id, slug: skill.slug, name: skill.name, description: skill.description,
      category: skill.category.name, origin: skill.origin, source: skill.source, revision: skill.revision,
      publishedReleaseId: skill.publishedReleaseId, hasUnpublishedChanges: status.hasUnpublishedChanges,
      digest: status.digest, reviewId: status.review?.id ?? null, check: status.review?.state ?? 'not_checked',
      paths: pages.map(p => p.path),
      page: page && { pageId: page.id, path: page.path, pageRevision: page.revision,
        versionId: page.versions[0]?.id, publishedVersionId: page.publishedVersionId,
        body: body.slice(start, end), nextOffset: end < body.length ? end : null } }
  }, { isolationLevel: 'RepeatableRead' })
}

async function changeSkill(context: McpToolContext, raw: Record<string, unknown>) {
  const { skillId, revision, change } = write.parse(raw)
  const actor = context.actorContext
  const recheck = admit(context, true)
  if (change.action === 'check') {
    const result = await checkPlatformSkill(context.prisma, actor, skillId, revision, recheck)
    return { skillId, revision, reviewId: result.id, digest: result.digest, check: result.state, published: false }
  }
  const saved = await updatePlatformSkillPage(context.prisma, actor.actor.actorId, skillId, change.pageId,
    { revision: change.pageRevision, body: change.body, changeComment: change.changeComment }, { revision, recheck })
  return { skillId, pageId: saved.id, pageRevision: saved.revision, versionId: saved.latestVersion?.id,
    publishedVersionId: saved.publishedVersionId, published: false }
}

async function publishSkill(context: McpToolContext, raw: Record<string, unknown>) {
  const { skillId, revision, ...pins } = decision.parse(raw)
  const result = await publishPlatformSkill(context.prisma, context.actorContext.actor.actorId, skillId, revision,
    { ...pins, recheck: admit(context, true) })
  return { skillId, published: true, publishedReleaseId: result.releaseId,
    digest: pins.digest, reviewId: pins.reviewId }
}

type WithPerson = (context: McpToolContext, name: string,
  work: (current: McpToolContext) => Promise<unknown>) => Promise<unknown>

export function platformSkillApprovalTools(withPerson: WithPerson): McpToolDefinition[] {
  const run = (name: string, handle: McpToolDefinition['run']): McpToolDefinition['run'] => async (context, input) => {
    try {
      return await withPerson(context, name, current => handle(current, input))
    } catch (error) {
      if (error instanceof PairedApprovalAuthorityError) return { status: 403, code: error.code, error: error.message }
      if (error instanceof PlatformSkillError || error instanceof CatalogContentReviewError) {
        return { status: error.status, code: 'PLATFORM_SKILL_REFUSED', error: error.message }
      }
      throw error
    }
  }
  return [
    { name: get, title: 'Read a platform skill and its publication status', effect: 'read', openWorld: false,
      description: 'Platform superusers only. Read a bundle by slug, its live release, current revisions, pending edits '
        + 'and check result. Read each path before publishing. Continue a long document with offset and expectedRevision.',
      inputSchema: read.shape, run: run(get, readSkill) },
    { name: edit, title: 'Edit or check a platform skill', effect: 'write', openWorld: true,
      description: 'Platform superusers only. Save one existing page in the current working copy, or request a content '
        + 'check of the entire bundle. Neither operation publishes. Read the skill again to see the current result.',
      inputSchema: write.shape, run: run(edit, changeSkill) },
    { name: publish, title: 'Publish the reviewed platform skill', effect: 'write', openWorld: true,
      description: 'Publish only when the person authorizes making this exact bundle available to all teams. Requires '
        + 'a platform superuser, the current revision, prior release ID (null for first use), digest and clean review ID. '
        + 'Cannot override an unavailable check. Read back the release after publication.',
      inputSchema: decision.shape, run: run(publish, publishSkill) },
  ]
}
