import Fastify, { type FastifyInstance } from 'fastify'
import { redactRequestLogUrl } from './lib/request-log-url.js'
import { createFastifyTrustProxyConfig } from './lib/server-context.js'
import { createAppResourceOwner } from './app-resource-owner.js'
import type { PrismaClientLease } from '@nessie/db'

export type ApiFastifyFactory = typeof Fastify

export const createOwnedFastifyApp = async (
  prismaLease: PrismaClientLease,
  trustedProxyHops: number,
  fastifyFactory: ApiFastifyFactory = Fastify,
): Promise<{ app: FastifyInstance; resourceOwner: ReturnType<typeof createAppResourceOwner> }> => {
  let app: FastifyInstance
  try {
    app = fastifyFactory({
      trustProxy: createFastifyTrustProxyConfig(trustedProxyHops),
      logger: {
        redact: {
          paths: ['req.url'],
          censor: (value: unknown) =>
            typeof value === 'string'
              ? redactRequestLogUrl(value)
              : value,
        },
      },
    })
  } catch (cause) {
    try {
      await prismaLease.release()
    } catch (cleanupError) {
      throw new AggregateError([cause, cleanupError], 'Fastify construction failed and Prisma lease cleanup failed.', { cause })
    }
    throw cause
  }

  const resourceOwner = createAppResourceOwner(app)
  resourceOwner.own(() => prismaLease.release())
  // Fastify runs onClose hooks in reverse registration order. Register this
  // first so route and plugin hooks release their own resources before ours.
  resourceOwner.attach()
  return { app, resourceOwner }
}
