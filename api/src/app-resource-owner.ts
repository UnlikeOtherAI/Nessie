import type { FastifyInstance } from 'fastify'

export type AppResourceOwner = {
  /** Register cleanup immediately after acquisition; returns a transfer handle. */
  own: (close: () => void | Promise<void>) => () => void
  /** Register the app close hook before plugins so Fastify's LIFO hooks run it last. */
  attach: () => void
  close: () => Promise<void>
}

export type AppConstructionPhase = 'plugins' | 'credential-separation' | 'routes' | 'maintenance'

type OwnedResource = { close: () => void | Promise<void>; active: boolean }

/** One reverse-order shutdown stack for the resources owned by one Fastify app. */
export const createAppResourceOwner = (app: FastifyInstance): AppResourceOwner => {
  const resources: OwnedResource[] = []
  let closePromise: Promise<void> | undefined
  let attached = false

  const close = (): Promise<void> => {
    closePromise ??= (async () => {
      const errors: unknown[] = []
      for (const resource of [...resources].reverse()) {
        if (!resource.active) continue
        resource.active = false
        try {
          await resource.close()
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length > 0) throw new AggregateError(errors, 'One or more API app resources failed to close.')
    })()
    return closePromise
  }

  return {
    own(closeResource) {
      if (closePromise) throw new Error('Cannot add an API app resource after shutdown has started.')
      const resource = { close: closeResource, active: true }
      resources.push(resource)
      return () => { resource.active = false }
    },
    attach() {
      if (attached) return
      if (closePromise) throw new Error('Cannot attach an API app resource owner after shutdown has started.')
      attached = true
      app.addHook('onClose', close)
    },
    close,
  }
}

/** Close Fastify plugins and every acquired resource when app construction rejects. */
export const closeAfterConstructionFailure = async (
  app: FastifyInstance,
  owner: AppResourceOwner,
  cause: unknown,
): Promise<never> => {
  const cleanupErrors: unknown[] = []
  try {
    await app.close()
  } catch (error) {
    cleanupErrors.push(error)
  }
  try {
    // app.close runs this hook on the normal path; the direct call covers a
    // Fastify/plugin failure before its close hooks could be reached.
    await owner.close()
  } catch (error) {
    cleanupErrors.push(error)
  }
  if (cleanupErrors.length > 0) {
    throw new AggregateError(
      [cause, ...cleanupErrors],
      'API app construction failed and cleanup reported errors.',
      { cause },
    )
  }
  throw cause
}

export const withAppConstructionCleanup = async <T>(
  app: FastifyInstance,
  owner: AppResourceOwner,
  construct: () => Promise<T>,
): Promise<T> => {
  try {
    return await construct()
  } catch (error) {
    return closeAfterConstructionFailure(app, owner, error)
  }
}

export const startOwnedEmbeddedWorker = async <T extends { stop: () => Promise<void> }>(
  owner: AppResourceOwner,
  start: () => Promise<T>,
): Promise<T> => {
  const worker = await start()
  owner.own(() => worker.stop())
  return worker
}
