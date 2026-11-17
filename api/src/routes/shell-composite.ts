import type { FastifyRequest } from 'fastify'
import type { CompositeRefusal } from '@nessie/schemas'
import { readCompositeOptionalMember, compositeFailureOf, reportCompositeMemberFailure } from '../lib/composite-read.js'
import { ShellReadRefusal } from './shell-operation.js'
import { billingFailureOf } from './billing-request.js'

/** Shared boot outcome policy; every member is isolated, including serializer faults. */
export const readShellComposite = async (request: FastifyRequest,
  operations: Record<string, () => Promise<unknown>>, paths: Record<string, string>,
) => {
  const data: Record<string, unknown> = {}
  const refusals: Record<string, CompositeRefusal> = {}
  await Promise.all(Object.entries(operations).map(async ([member, read]) => {
    const result = await readCompositeOptionalMember(member, read,
      error => compositeFailureOf(request, error, wrapped => wrapped.cause instanceof ShellReadRefusal
        ? wrapped.cause.failure : billingFailureOf(wrapped.cause)),
      (name, failure) => reportCompositeMemberFailure(request, paths[name] ?? request.routeOptions.url ?? '/api/shell', failure))
    if ('failure' in result) refusals[member] = result.failure
    else data[member] = result.data
  }))
  return { ...data, refusals }
}
