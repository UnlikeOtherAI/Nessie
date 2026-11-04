import {
  EXECUTOR_FOLDER_SYNC_ERROR_CODES,
  type ExecutorFolderSyncErrorCode,
} from '@nessie/schemas'

/**
 * Every refusal a folder-sync route answers with
 * (docs/standards/folder-sync.md → "Error codes"). The status is fixed by the
 * code, so a route maps the error without deciding anything itself.
 */

const STATUS: Readonly<Record<ExecutorFolderSyncErrorCode, number>> = {
  EXECUTOR_FOLDER_SYNC_NOT_REQUESTED: 409,
  EXECUTOR_FOLDER_SYNC_NOT_CONFIRMED: 409,
  EXECUTOR_FOLDER_SYNC_PRIVATE_ONLY: 403,
  EXECUTOR_FOLDER_SYNC_PAUSED: 409,
  EXECUTOR_FOLDER_SYNC_DISABLED: 409,
  EXECUTOR_FOLDER_SYNC_REAUTHORIZE: 409,
  EXECUTOR_FOLDER_SYNC_UNAVAILABLE: 503,
  EXECUTOR_FOLDER_SYNC_CONFLICT: 409,
  EXECUTOR_FOLDER_SYNC_OPERATION_MISMATCH: 409,
  EXECUTOR_FOLDER_SYNC_CURSOR_EXPIRED: 410,
  EXECUTOR_FOLDER_SYNC_READ_ONLY: 403,
  EXECUTOR_FOLDER_SYNC_NOT_FOUND: 404,
  EXECUTOR_FOLDER_SYNC_TOO_LARGE: 413,
  EXECUTOR_FOLDER_SYNC_QUOTA_EXCEEDED: 507,
  EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID: 400,
  EXECUTOR_FOLDER_SYNC_UPLOAD_EXPIRED: 410,
  EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID: 400,
  EXECUTOR_FOLDER_SYNC_RATE_LIMITED: 429,
  EXECUTOR_FOLDER_SYNC_OWNER_ONLY: 403,
  EXECUTOR_FOLDER_SYNC_HELD_DELETES_CHANGED: 409,
  EXECUTOR_FOLDER_SYNC_STATE_INVALID: 409,
}

export class FolderSyncError extends Error {
  readonly status: number

  constructor(
    readonly code: ExecutorFolderSyncErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'FolderSyncError'
    this.status = STATUS[code]
  }
}

type CodeName = keyof typeof EXECUTOR_FOLDER_SYNC_ERROR_CODES

export const folderSyncError = (
  name: CodeName,
  message: string,
  details?: Record<string, unknown>,
): FolderSyncError => new FolderSyncError(EXECUTOR_FOLDER_SYNC_ERROR_CODES[name], message, details)

/**
 * The per-executor windows a machine key alone can spend (`@nessie/db`
 * rate-limit store). Downloads have their own: an initial sync is one GET per
 * file, so a team of 5,000 files needs about nine minutes at 600 a minute,
 * where sharing the calls window (or the old per-IP 120) made it most of an
 * hour. Every other call keeps the calls window; an upload part counts in
 * both the calls and the parts windows.
 */
export const FOLDER_SYNC_RATE = {
  windowMs: 60_000,
  calls: { bucket: 'executor.folder_sync.executor', max: 600 },
  downloads: { bucket: 'executor.folder_sync.downloads', max: 600 },
  parts: { bucket: 'executor.folder_sync.parts', max: 60 },
} as const
