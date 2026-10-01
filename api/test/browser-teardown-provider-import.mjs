import { registerHooks } from 'node:module'

// The shared fixture must use the production DB registry used by the built
// runtime, including its private WeakMaps and scoped client. No function is fake.
const fixtures = new Set([
  new URL('../../packages/db/test/helpers/browser-teardown-fixture.ts', import.meta.url).href,
  new URL('../../packages/db/test/helpers/maintenance-fixture.ts', import.meta.url).href,
])
registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(fixtures.has(context.parentURL) && specifier === '../../src/index.js'
      ? '@nessie/db' : specifier, context)
  },
})
