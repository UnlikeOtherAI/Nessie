import { PrismaClient } from '@prisma/client'
import { seedWeeklyPublication } from './weekly-publication-seed.js'

const db = new PrismaClient()
try {
  console.log(JSON.stringify(await seedWeeklyPublication(db), null, 2))
} finally {
  await db.$disconnect()
}
