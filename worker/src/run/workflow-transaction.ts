import type { Prisma, PrismaClient } from '@prisma/client'

export type PrismaLike = PrismaClient | Prisma.TransactionClient

export const withTransaction = async <T>(
  prisma: PrismaLike,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  if ('$transaction' in prisma) {
    return prisma.$transaction((tx) => work(tx))
  }

  return work(prisma)
}
