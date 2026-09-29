import { createHash } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  AddSkillReferenceBodySchema,
  isScriptFileName,
  SKILL_REFERENCES_MAX,
  skillReferenceMimeType,
  utf8ByteLength,
  type AuthorizedActionContext,
  type SkillRecord,
} from '@nessie/schemas'

import { assertCanEditSkill, resolveSkillViewer, SkillError } from './skill-authority.js'
import { requireSkill, skillDirectoryLock, skillInclude, toSkillRecord } from './skills.js'

/**
 * A skill's reference files: text the agent opens on demand, never prompt
 * text, so adding or removing one changes no revision. Text only, each
 * bounded, at most ten, one name each.
 */

export const hashSkillReferenceBody = (body: string): string =>
  createHash('sha256').update(body, 'utf8').digest('hex')

export const addSkillReference = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  skillId: string,
  input: unknown,
): Promise<SkillRecord> => {
  const body = AddSkillReferenceBodySchema.parse(input)
  const viewer = await resolveSkillViewer(prisma, context)
  if (isScriptFileName(body.name)) {
    throw new SkillError('SKILL_REFERENCE_SCRIPT', 'A skill carries text, never a program.', 400, 'name')
  }
  const mimeType = skillReferenceMimeType(body.name)
  if (!mimeType) {
    throw new SkillError(
      'SKILL_REFERENCE_NOT_TEXT', 'A reference is a .md, .txt, .csv, .json or .yaml file.', 400, 'name',
    )
  }
  return prisma.$transaction(async (tx) => {
    await skillDirectoryLock(tx, viewer.actor.organizationId)
    const current = await requireSkill(tx, viewer, skillId)
    assertCanEditSkill(viewer, current)
    if (current.references.length >= SKILL_REFERENCES_MAX) {
      throw new SkillError('SKILL_REFERENCES_FULL', `A skill holds at most ${SKILL_REFERENCES_MAX} files.`, 409, 'name')
    }
    if (current.references.some((reference) => reference.name.toLowerCase() === body.name.toLowerCase())) {
      throw new SkillError('SKILL_REFERENCE_NAME_TAKEN', `This skill already has “${body.name}”.`, 409, 'name')
    }
    const reference = await tx.skillReference.create({
      data: {
        skillId: current.id,
        name: body.name,
        mimeType,
        bytes: utf8ByteLength(body.body),
        contentHash: hashSkillReferenceBody(body.body),
        body: body.body,
      },
      select: { id: true },
    })
    const row = await tx.skill.findUniqueOrThrow({ where: { id: current.id }, include: skillInclude(viewer) })
    await writeAuditEntryInTransaction(tx, {
      organizationId: viewer.actor.organizationId,
      actorType: 'user',
      actorId: viewer.actor.userId,
      action: 'skill.updated',
      resourceType: 'skill',
      resourceId: row.id,
      outcome: 'success',
      requestId: context.actionContext.requestId,
      metadata: { slug: row.slug, changed: ['references'], referenceId: reference.id, referenceAdded: true },
    })
    return toSkillRecord(row, viewer)
  }, { timeout: 30_000 })
}

export const removeSkillReference = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  skillId: string,
  referenceId: string,
): Promise<SkillRecord> => {
  const viewer = await resolveSkillViewer(prisma, context)
  return prisma.$transaction(async (tx) => {
    await skillDirectoryLock(tx, viewer.actor.organizationId)
    const current = await requireSkill(tx, viewer, skillId)
    assertCanEditSkill(viewer, current)
    const removed = await tx.skillReference.deleteMany({ where: { id: referenceId, skillId: current.id } })
    if (removed.count === 0) throw new SkillError('SKILL_REFERENCE_NOT_FOUND', 'Reference not found.', 404)
    const row = await tx.skill.findUniqueOrThrow({ where: { id: current.id }, include: skillInclude(viewer) })
    await writeAuditEntryInTransaction(tx, {
      organizationId: viewer.actor.organizationId,
      actorType: 'user',
      actorId: viewer.actor.userId,
      action: 'skill.updated',
      resourceType: 'skill',
      resourceId: row.id,
      outcome: 'success',
      requestId: context.actionContext.requestId,
      metadata: { slug: row.slug, changed: ['references'], referenceId, referenceAdded: false },
    })
    return toSkillRecord(row, viewer)
  }, { timeout: 30_000 })
}

/** One reference's text, for the agent's read and the admin's download. */
export const readSkillReference = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  skillId: string,
  referenceId: string,
): Promise<{ name: string; mimeType: string; body: string }> => {
  const viewer = await resolveSkillViewer(prisma, context)
  const reference = await prisma.skillReference.findFirst({
    where: { id: referenceId, skill: { id: skillId, organizationId: viewer.actor.organizationId } },
    select: { name: true, mimeType: true, body: true },
  })
  if (!reference) throw new SkillError('SKILL_REFERENCE_NOT_FOUND', 'Reference not found.', 404)
  return reference
}
