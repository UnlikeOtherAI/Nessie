# Required instruction restore evidence

The actual source Vite/Fastify/PostgreSQL journey passed headless on Maxis at
1280 × 900 and 390 × 900. There are **24 Before and 34 After captures**.

- Before source: `483a1cd044577d389ae346e5b4d22aa60f5e7cab`.
- After source: `faba074da4`; the subsequent source change `2771eecfc5` only
  wraps the same availability condition to satisfy the line limit.
- Each original journey manifest records the source revision and capture order.
  [files.json](files.json) gives the exact PNG paths and SHA-256 values.
- [The verification guide](../agent-core-restore.md) names every screen/state,
  the real server boundaries and the neutral shell/transport fixtures.

Both viewports cover loading, the unavailable required file, and all nine
other agent sections. The After journey also covers a reader who cannot
restore, read error/Retry, restore failure, pending restore, restored canonical
fields and a saved canonical edit. The base has no restore action: its
`restore-unavailable` capture is the explicit Before counterpart for the new
restore states.

The journey asserts that Settings saves send no instruction fields while the
core is unreadable, a reachable header action receives no unreadable retired
instruction text, the restore error has no duplicate obscuring toast, and the
published edit reads back through the canonical source. No avatar is saved,
no generation provider is called, and no production service is modified.

Focused gates passed with a dedicated exported database: API 51, knowledge 17,
worker core recovery 10 and worker document unit cases 9; zero skipped. Scoped
server lint/typecheck/build and admin lint/typecheck passed. No native inputs
changed or native builds ran. Markdown structure lint passed.

Embed the matching full PNGs directly in the PR description, labelled by
screen/state, viewport and Before/After; this directory is the durable source
for those images, not a substitute gallery link.
