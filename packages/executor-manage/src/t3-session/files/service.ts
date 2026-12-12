import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { ExecutorT3Descriptors } from '@nessie/schemas/t3-session'
import * as Schema from 'effect/Schema'
import { requireHostSession } from '../../executor-session-access.js'
import { SessionFilesError, sessionFileResourcePath,
  type SessionFileMethod, type SessionFileOperation, type SessionFileTarget,
  type SessionFilesTransport, type SessionFileByteReply, type SessionFileResult } from './contracts.js'

export interface SessionFilesDeps { readonly prisma: PrismaClient; readonly transport?: SessionFilesTransport }
export interface SessionFileAddress { readonly executorId: string; readonly sessionId: string }
const methods: readonly SessionFileMethod[] = ['attachments.createUploadUrl', 'attachments.delete', 'assets.createUrl']

export function parseSessionFileOperation(value: unknown): SessionFileOperation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SessionFilesError('invalid')
  const record = value as Record<string, unknown>
  if (Object.keys(record).some(key => !['method', 'commandId', 'input'].includes(key))
    || typeof record.commandId !== 'string' || record.commandId.length === 0 || record.commandId.length > 512
    || !methods.includes(record.method as SessionFileMethod)) throw new SessionFilesError('invalid')
  const method = record.method as SessionFileMethod
  try {
    // Decode each original descriptor; never retype the original asset/attachment union in Zod.
    switch (method) {
      case 'attachments.createUploadUrl': return { method, commandId: record.commandId,
        input: Schema.decodeUnknownSync(ExecutorT3Descriptors[method].payloadSchema,
          { onExcessProperty: 'error' })(record.input) }
      case 'attachments.delete': return { method, commandId: record.commandId,
        input: Schema.decodeUnknownSync(ExecutorT3Descriptors[method].payloadSchema,
          { onExcessProperty: 'error' })(record.input) }
      case 'assets.createUrl': return { method, commandId: record.commandId,
        input: Schema.decodeUnknownSync(ExecutorT3Descriptors[method].payloadSchema,
          { onExcessProperty: 'error' })(record.input) }
    }
  } catch { throw new SessionFilesError('invalid') }
}

function validateResult(reply: SessionFileResult): SessionFileResult {
  try {
    switch (reply.method) {
      case 'attachments.createUploadUrl': return { method: reply.method,
        result: Schema.decodeUnknownSync(ExecutorT3Descriptors[reply.method].successSchema,
          { onExcessProperty: 'error' })(reply.result) }
      case 'attachments.delete': return { method: reply.method,
        result: Schema.decodeUnknownSync(ExecutorT3Descriptors[reply.method].successSchema,
          { onExcessProperty: 'error' })(reply.result) }
      case 'assets.createUrl': return { method: reply.method,
        result: Schema.decodeUnknownSync(ExecutorT3Descriptors[reply.method].successSchema,
          { onExcessProperty: 'error' })(reply.result) }
    }
    throw new SessionFilesError('changed')
  } catch { throw new SessionFilesError('changed') }
}

async function resolveTarget(deps: SessionFilesDeps, actor: AuthorizedActionContext,
  address: SessionFileAddress, ownerOnly: boolean): Promise<SessionFileTarget> {
  // Rechecks pass a full target; never leak its source keys into Prisma's host-id filters.
  const hostAddress = { executorId: address.executorId, sessionId: address.sessionId }
  await requireHostSession(deps.prisma, actor, hostAddress, ownerOnly)
  const source = await deps.prisma.executorT3SessionSource.findUnique({
    where: { executorId_sessionId: hostAddress },
    select: { executorId: true, sessionId: true, environmentId: true, threadId: true, physicalRootKey: true,
      sourceState: true, environment: { select: { sourceConflict: true } },
      sourceRoot: { select: { availability: true } } },
  })
  if (!source || source.sourceState === 'deleted' || !source.physicalRootKey
    || source.environment.sourceConflict || source.sourceRoot?.availability !== 'available') {
    throw new SessionFilesError('denied')
  }
  return { executorId: source.executorId, sessionId: source.sessionId, environmentId: source.environmentId,
    threadId: source.threadId, physicalRootKey: source.physicalRootKey }
}

/** Current canonical session predicate is necessary but not sufficient: the signed
 * transport separately requires original-human/custody and physical-resource proof.
 * No FileService.store call: these bytes remain on the selected executor.
 */
export async function callSessionFiles(deps: SessionFilesDeps, actor: AuthorizedActionContext,
  address: SessionFileAddress, value: unknown, signal: AbortSignal) {
  const operation = parseSessionFileOperation(value)
  if (!deps.transport) throw new SessionFilesError('unbound')
  const target = await resolveTarget(deps, actor, address, operation.method !== 'assets.createUrl')
  signal.throwIfAborted()
  const result = validateResult(await deps.transport.call({ actor, target, operation, signal }))
  await recheckTarget(deps, actor, target, operation.method !== 'assets.createUrl', signal)
  if (result.method !== operation.method) throw new SessionFilesError('changed')
  if (result.result && typeof result.result === 'object' && 'relativeUrl' in result.result) {
    // The broker remaps the original URL to this authenticated, opaque resource route.
    const prefix = sessionFileResourcePath(target, '0'.repeat(32)).slice(0, -32)
    const url = result.result.relativeUrl
    try {
      const [id, ...suffix] = url.slice(prefix.length).split('/')
      const relativePath = suffix.length ? suffix.map(part => decodeURIComponent(part)).join('/') : undefined
      if (!url.startsWith(prefix) || !id || sessionFileResourcePath(target, id, relativePath) !== url) {
        throw new SessionFilesError('changed')
      }
    } catch {
      throw new SessionFilesError('changed')
    }
  }
  return result
}

async function recheckTarget(deps: SessionFilesDeps, actor: AuthorizedActionContext,
  target: SessionFileTarget, write: boolean, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const current = await resolveTarget(deps, actor, target, write)
  if (JSON.stringify(current) !== JSON.stringify(target)) throw new SessionFilesError('changed')
}

export async function transferSessionFile(deps: SessionFilesDeps, actor: AuthorizedActionContext,
  address: SessionFileAddress, input: {
    readonly resourceId: string; readonly relativePath?: string
    readonly method: 'PUT' | 'GET' | 'HEAD'; readonly range?: string
    readonly ifRange?: string; readonly body?: AsyncIterable<Uint8Array>; readonly signal: AbortSignal
  }): Promise<SessionFileByteReply> {
  sessionFileResourcePath(address, input.resourceId, input.relativePath)
  if (input.method === 'PUT' && input.relativePath !== undefined) throw new SessionFilesError('invalid')
  if (!deps.transport) throw new SessionFilesError('unbound')
  const write = input.method === 'PUT'
  const target = await resolveTarget(deps, actor, address, write)
  const check = () => recheckTarget(deps, actor, target, write, input.signal)
  const guarded = async function* (bytes: AsyncIterable<Uint8Array>) {
    await check()
    for await (const chunk of bytes) {
      await check()
      if (!(chunk instanceof Uint8Array) || chunk.byteLength > 1024 * 1024) {
        throw new SessionFilesError('invalid')
      }
      yield chunk
    }
    await check()
  }
  await check()
  const result = await deps.transport.transfer({ ...input, actor, target,
    ...(input.body ? { body: guarded(input.body) } : {}) })
  await check()
  return { ...result, ...(result.body ? { body: guarded(result.body) } : {}) }
}
