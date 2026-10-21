/**
 * Where the local admin is. The resolver is `@nessie/config`'s, shared with
 * the worker, so the address local mode trusts and returns people to is the
 * one a newsletter's unsubscribe link carries.
 */
export { DEFAULT_ADMIN_PORT, localAdminOrigin, localAdminOrigins, resolveAdminPort } from '@nessie/config'
