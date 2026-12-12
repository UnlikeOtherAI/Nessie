import type { PrismaClient } from '@prisma/client'

/** Fail the initial dispatch transaction while leaving failure recording available. */
export const failFirstDispatchTransaction = (prisma: PrismaClient): PrismaClient => {
  let shouldFail = true
  return new Proxy(prisma, {
    get(target, property) {
      if (property === '$transaction') {
        return async <T>(callback: (tx: unknown) => Promise<T>): Promise<T> => {
          if (shouldFail) {
            shouldFail = false
            throw new Error('transient dispatch failure')
          }
          return target.$transaction(callback as never)
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
