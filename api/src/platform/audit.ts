/**
 * Platform facade for transactional audit writes so sections do not reach into
 * legacy `api/src/services/` internals.
 */
export { emitAuditEvent } from '../services/audit.js'
