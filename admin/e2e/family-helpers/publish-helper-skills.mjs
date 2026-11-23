// Test setup for the family Helpers journey: publishes the helpers' platform
// skills in the local database, as a platform superuser does in Admin ›
// Advanced › Skills before a recruit can be hired (docs/standards/nessie-recruits.md).
// The API seeds each skill as a draft at start; this gives each one without a
// published release an empty release and points the skill at it. Local
// databases only: it refuses anything but a 127.0.0.1 or localhost address.
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'

export const HELPER_SKILL_SLUGS = [
  'maths-tutor', 'languages-tutor', 'science-tutor', 'history-tutor', 'study-coach',
  'meals-and-shopping', 'calendar-keeper', 'household-paperwork', 'family-holidays',
]

export const publishHelperSkills = async () => {
  const url = databaseUrl()
  const host = url ? new URL(url).hostname : ''
  if (!['127.0.0.1', 'localhost'].includes(host)) throw new Error('Refusing to publish skills outside a local database')
  const { PrismaClient } = createRequire(resolve(REPO_ROOT, 'api', 'package.json'))('@prisma/client')
  const prisma = new PrismaClient({ datasources: { db: { url } } })
  try {
    const published = []
    for (const slug of HELPER_SKILL_SLUGS) {
      const skill = await prisma.platformSkill.findUnique({
        select: { description: true, id: true, name: true, publishedReleaseId: true }, where: { slug },
      })
      if (!skill) throw new Error(`The API has not seeded the ${slug} skill yet`)
      if (skill.publishedReleaseId) continue
      const release = await prisma.platformSkillRelease.create({ data: {
        category: 'Product guidance', description: skill.description, documents: [], name: skill.name,
        skillId: skill.id,
      } })
      await prisma.platformSkill.update({ data: { publishedReleaseId: release.id }, where: { id: skill.id } })
      published.push(slug)
    }
    return published
  } finally {
    await prisma.$disconnect()
  }
}
