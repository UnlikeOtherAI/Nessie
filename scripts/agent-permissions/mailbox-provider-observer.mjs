import { registerHooks } from 'node:module'

// Replace only the provider transport on the two production Gmail readers.
// Auth, token selection, mailbox grants and the loopback network guard run normally.
if (!globalThis[Symbol.for('nessie.test.loopbackOnly')]) throw new Error('Loopback guard required')
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context)
    if (specifier !== '@nessie/runtime' || !/\/pa-tools\/(gmail-tools|google-fetch)\.ts$/.test(context.parentURL ?? '')) {
      return result
    }
    const source = `export * from ${JSON.stringify(result.url)};
      export const safeFetch = (...args) => globalThis[Symbol.for('nessie.fixture.mailFetch')]('worker', ...args);`
    return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
  },
})
