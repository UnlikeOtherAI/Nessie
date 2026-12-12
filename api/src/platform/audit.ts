/**
 * Platform facade for transactional audit writes and queries so sections do
 * not reach into legacy `api/src/services/` internals.
 */
export {
  buildAuditLogWhere,
  emitAuditEvent,
  getAuditLogEntry,
  getAuditLogSummary,
  listAuditLogs,
  toAuditLogRecord,
  type AuditEmitInput,
  type AuditLogFilters,
  type AuditLogRecord,
} from '../services/audit.js'
