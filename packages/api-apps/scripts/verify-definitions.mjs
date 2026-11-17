// Loading the built package parses every definition (src/index.ts), so a
// definition that fails its schema fails the build as well as the tests.
const { API_APP_DEFINITIONS } = await import('../dist/index.js')
if (!Array.isArray(API_APP_DEFINITIONS) || API_APP_DEFINITIONS.length === 0) {
  throw new Error('No API app definitions were built.')
}
