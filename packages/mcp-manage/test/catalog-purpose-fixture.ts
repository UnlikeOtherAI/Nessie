import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'

/** Model the conditional candidate write; repeat probes cannot replace admitted purpose metadata. */
export const catalogPurposeFixture = (catalogEntryId: string) => {
  let purposeDescriptor: Prisma.InputJsonValue | null = null
  return {
    read: () => purposeDescriptor,
    updateMany: async (args: {
      where: { id: string; purposeDescriptor: { equals: typeof Prisma.DbNull } }
      data: { purposeDescriptor: Prisma.InputJsonValue }
    }) => {
      assert.deepEqual(args.where, { id: catalogEntryId, purposeDescriptor: { equals: Prisma.DbNull } })
      if (purposeDescriptor !== null) return { count: 0 }
      purposeDescriptor = args.data.purposeDescriptor
      return { count: 1 }
    },
  }
}
