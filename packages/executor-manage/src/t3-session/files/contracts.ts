import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ExecutorT3Descriptor } from '@nessie/schemas/t3-session'

export type SessionFileMethod = 'attachments.createUploadUrl' | 'attachments.delete' | 'assets.createUrl'
export type SessionFileOperation = { [M in SessionFileMethod]: {
  readonly method: M
  readonly commandId: string
  readonly input: ExecutorT3Descriptor<M>['payloadSchema']['Type']
} }[SessionFileMethod]
export type SessionFileResult = { [M in SessionFileMethod]: {
  readonly method: M
  readonly result: ExecutorT3Descriptor<M>['successSchema']['Type']
} }[SessionFileMethod]

/** Exact original ids stay separate from the existing host-session UUID. */
export interface SessionFileTarget {
  readonly executorId: string
  readonly sessionId: string
  readonly environmentId: string
  readonly threadId: string
  readonly physicalRootKey: string
}
export interface SessionFileByteReply {
  readonly status: 200 | 204 | 206 | 400 | 404 | 409 | 410 | 413 | 416
  readonly headers: Readonly<Record<string, string>>
  readonly body?: AsyncIterable<Uint8Array>
}

/** T08/T09 signed broker seam, not an authorization callback factory. UNBOUND in
 * production at this checkpoint. It must use T03C's live original-human authority,
 * admitted resource owner and epoch/generation fences before creating FileAccess.
 * A transport cannot certify itself by returning this shape. Resource handles are
 * opaque, actor/source/purpose-bound, expiring and never a filesystem path or URL.
 */
export interface SessionFilesTransport {
  call(input: { actor: AuthorizedActionContext; target: SessionFileTarget;
    operation: SessionFileOperation; signal: AbortSignal }): Promise<SessionFileResult>
  /** relativePath is decoded; encode segments once for the original resolver. */
  transfer(input: { actor: AuthorizedActionContext; target: SessionFileTarget;
    resourceId: string; relativePath?: string; method: 'PUT' | 'GET' | 'HEAD'; range?: string; ifRange?: string;
    body?: AsyncIterable<Uint8Array>; signal: AbortSignal }): Promise<SessionFileByteReply>
}

export class SessionFilesError extends Error {
  constructor(readonly code: 'unbound' | 'invalid' | 'denied' | 'changed' | 'expired') {
    super(`T3 session files: ${code}`)
    this.name = 'SessionFilesError'
  }
}

export function sessionFileResourcePath(target: Pick<SessionFileTarget, 'executorId' | 'sessionId'>,
  resourceId: string, relativePath?: string): string {
  if (!/^[A-Za-z0-9_-]{32,256}$/u.test(resourceId)) throw new SessionFilesError('invalid')
  const parts = relativePath?.split('/')
  if (parts && (relativePath!.length > 2048 || parts.some(part => !part || part === '.' || part === '..'
    || /[\\\u0000:]/u.test(part)))) throw new SessionFilesError('invalid')
  return `/api/v1/executors/${encodeURIComponent(target.executorId)}/coding-sessions/`
    + `${encodeURIComponent(target.sessionId)}/files/resources/${resourceId}`
    + (parts ? '/' + parts.map(part => encodeURIComponent(part)).join('/') : '')
}
