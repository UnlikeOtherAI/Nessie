import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ensureUoaPrincipalReference } from '../src/uoa-principal-reference.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('verified UOA subjects keep one stable reference with no copied profile or local credential', async () => {
  const prisma = new PrismaClient()
  const subject = `uoa-reference-${randomUUID()}`
  try {
    const references = await Promise.all(Array.from({ length: 12 }, () => ensureUoaPrincipalReference(prisma, subject)))
    const first = references[0]!
    assert.ok(references.every(reference => reference.id === first.id))
    const row = await prisma.user.findUniqueOrThrow({ where: { id: first.id } })
    assert.equal(row.uoaSub, subject)
    for (const value of [row.email, row.displayName, row.avatarUrl, row.avatarAttachmentId,
      row.passwordHash, row.pronouns]) assert.equal(value, null)
    assert.equal(await prisma.organizationMember.count({ where: { userId: first.id } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { userId: first.id } }), 0)
    assert.equal(await prisma.projectMember.count({ where: { userId: first.id } }), 0)
    assert.equal((await ensureUoaPrincipalReference(prisma, subject)).id, first.id)
  } finally {
    await prisma.user.deleteMany({ where: { uoaSub: subject } })
    await prisma.$disconnect()
  }
})
