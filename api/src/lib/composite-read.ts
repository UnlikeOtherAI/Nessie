import type { FastifyRequest } from 'fastify'
import type { CompositeRefusal } from '@nessie/schemas'
import type { ApiFailure } from './api.js'
import { apiFailureOf, unexpectedApiFailure } from './error-handler.js'
import { reportApiResponseFailure } from './error-reporting.js'

export class CompositeReadError extends Error {
  constructor(readonly member: string, cause: unknown) {
    super('Composite member read failed', { cause })
  }
}

export const readCompositeMember = async <Value>(member: string, read: () => Promise<Value>): Promise<Value> => {
  try { return await read() }
  catch (error) { throw new CompositeReadError(member, error) }
}

export const readCompositeOptionalMember = async <Key extends string, Value>(
  member: Key, read: () => Promise<Value>, resolve: (error: CompositeReadError) => CompositeRefusal,
  report: (member: Key, failure: CompositeRefusal) => void,
): Promise<{ data: Value } | { failure: CompositeRefusal }> => {
  try { return { data: await readCompositeMember(member, read) } }
  catch (error) {
    if (!(error instanceof CompositeReadError)) throw error
    const failure = resolve(error)
    report(member, failure)
    return { failure }
  }
}

/** Known domain/global failures retain their mapper; unknown faults retain the global log and 500. */
export const compositeFailureOf = (request: FastifyRequest, error: CompositeReadError,
  knownFailureOf?: (error: CompositeReadError) => ApiFailure | null,
): CompositeRefusal => {
  try { return knownFailureOf?.(error) ?? apiFailureOf(error.cause) ?? unexpectedApiFailure(request, error.cause) }
  catch (failure) { return unexpectedApiFailure(request, failure) }
}

export const reportCompositeMemberFailure = (
  request: FastifyRequest, path: string, failure: CompositeRefusal,
): void => {
  reportApiResponseFailure(request, failure.status, path)
}
