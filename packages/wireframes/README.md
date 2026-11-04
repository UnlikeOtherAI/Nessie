# Shared wireframe renderer

This package builds the browser entry from the public
[`UnlikeOtherAI/wireframes`](https://github.com/UnlikeOtherAI/wireframes) repository
at the full revision in `package.json`. Nessie does not maintain a second
renderer. `wireframe-mobile` uses the same upstream browser entry.

`pnpm exec turbo run build --filter=@nessie/wireframes` bundles its CommonJS
engine and YAML reader into browser-compatible ESM. The API/worker use that
same module for package validation; the admin loads it with the package viewer.
The declarations describe only the upstream exports Nessie consumes.

When updating the pin, verify package parsing, shared components, page links,
Cards and Lines through the wireframe package journey before merging.
