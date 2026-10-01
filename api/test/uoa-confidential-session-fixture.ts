import assert from 'node:assert/strict'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'
import { createConfidentialUoaIssuerFixture } from './uoa-confidential-issuer-fixture.js'

/** Only the test parent owns offline setup; the issuer fixture also runs in serving-only children. */
export const createConfidentialUoaSessionFixture = async (options: { authBaseUrl?: string } = {}) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  assert.ok(process.env.DATABASE_URL)
  assert.equal(new URL(process.env.DATABASE_URL).pathname, new URL(url).pathname)
  const offline = new Client(url)
  await offline.connect()
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  try {
    const issuer = await createConfidentialUoaIssuerFixture({ ...options,
      prisma: getPrismaClient({ connectionLimit: 4 }) })
    const close = async () => {
      try { await issuer.close() }
      finally { await Promise.all([fixture.$disconnect(), offline.end()]) }
    }
    return { ...issuer, offline, fixture, close }
  } catch (error) {
    await Promise.allSettled([fixture.$disconnect(), offline.end(), disconnectPrismaClient()])
    throw error
  }
}
