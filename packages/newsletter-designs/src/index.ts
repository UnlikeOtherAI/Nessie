/**
 * Nessie's newsletter designs (docs/standards/newsletter.md → "Designs"),
 * where the admin, the API and the worker all read them: the admin's store,
 * the paired MCP tools, the agents' builtins and the designer chat start an
 * email from the same design by the same function (`designEmail`).
 */

export * from './choice.js'
export * from './designs.js'
export * from './listing.js'
export { NEWSLETTER_DESIGN_LOADERS } from './loaders.js'
export * from './request.js'
