/**
 * Legacy compatibility re-export for unmigrated callers.
 * Canonical implementation lives in `api/src/platform/errors.ts`.
 */
export {
  ApiDomainError,
  registerApiErrorHandler,
  type ApiDomainErrorInput,
} from '../platform/errors.js'
