/*
 * `@nessie/schemas/agent-packages`: the agent package and template shapes
 * (docs/standards/agent-templates.md). They are a subpath outside the index
 * because the admin's entry reads the index, and Rollup keeps a module in one
 * chunk: reachable from the index, these shapes would be downloaded before
 * the first render by everybody, when only the Agent templates pages and an
 * agent's download dialog use them (docs/standards/build-and-release.md →
 * "Hosted admin delivery and the bundle budget"). A package's key stays in
 * the index (`agent-package-key.ts`): the store shelf's wire shapes name it.
 */
export * from './agent-package.js'
export * from './agent-package-archive.js'
export * from './agent-template-records.js'
