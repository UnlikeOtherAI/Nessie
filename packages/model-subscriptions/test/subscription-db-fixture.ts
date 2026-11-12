import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createInMemorySubscriptionSecretStore } from '../src/secret-store.js'
import type { FundingOwnerAuthority } from '../src/agent-funding.js'

/** Isolated rows, real PostgreSQL transitions; only provider/vault I/O is substituted. */
export const subscriptionDatabase = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `subscription-lifecycle-${randomUUID()}`,
    externalOrgId: `uoa-${randomUUID()}` } })
  const user = await prisma.user.create({ data: { uoaSub: `subject-${randomUUID()}` } })
  const owner = { organizationId: org.id, userId: user.id }
  const store = createInMemorySubscriptionSecretStore()
  let time = Date.now()
  let access: 'allowed' | 'denied' | 'unavailable' = 'allowed'
  const ownerAuthority: FundingOwnerAuthority = async () => access !== 'allowed' ? { status: access }
    : { status: 'allowed', entitlements: { kind: 'uoa', ...owner, organizationRole: 'member', teamIds: [], teamRoles: {} } }
  const deps = { prisma, secretStore: store, now: () => new Date(time), ownerAuthority }
  t.after(async () => {
    await prisma.modelSubscriptionAuthState.deleteMany({ where: owner })
    await prisma.modelSubscriptionVaultTombstone.deleteMany({ where: owner })
    await prisma.modelSubscription.deleteMany({ where: owner })
    await prisma.organizationMember.deleteMany({ where: owner })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  return { prisma, owner, store, deps, advance: (ms = 180_000) => { time += ms },
    setAccess: (next: typeof access) => { access = next } }
}

export const barrier = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
