/**
 * Legacy compatibility re-exports for unmigrated route files.
 * Migrated sections under `api/src/sections/` import from `platform/http.js`.
 */
export {
  ApiAckSchema,
  createApiResponse,
  parseInput,
  parseRequest,
  sendAck,
  sendApiError,
  sendCreated,
  sendNoContent,
  sendSuccess,
  UuidSchema,
  type ApiAck,
} from '../platform/http.js'
