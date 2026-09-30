import { registerHooks } from 'node:module'

// The fixture imports production functions directly. Unrelated barrel modules
// are omitted while their canonical selectors integrate; no function is fake.
const entries = new Map([
  ['@nessie/team-admin', new URL('./team-home-shared-entry.ts', import.meta.url).href],
  ['@nessie/mcp-manage', new URL('./team-home-mcp-entry.ts', import.meta.url).href],
])
registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(entries.get(specifier) ?? specifier, context)
  },
})
