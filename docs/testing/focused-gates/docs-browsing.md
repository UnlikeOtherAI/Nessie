# Docs browsing gates

Run `pnpm exec turbo run test:wireframe-packages --filter=@nessie/admin --concurrency=1`
with `DATABASE_URL` exported. The admin unit gate covers the Docs category model,
project Docs children, named page filtering and shared resize-control wiring.
For package storage, imports or private editing changes, use the wider
[wireframe package gates](../wireframe-packages.md).

Run `pnpm --filter @nessie/admin test:e2e:sidebar-resize` locally and headless
on an isolated admin port. It drags Documents, Projects, Channels, Clients,
Admin and Your settings through two shrink/grow cycles, and resizes Finder
list/column views on desktop and phone. HTTP fixtures supply long document,
folder, space and project names. Labels must recover their full width after
widening; filename stems use end ellipsis while the extension stays visible.
Every resizable menu separator reveals the shared pill on hover.

`SIDEBAR_MENUS_LABEL` selects the screenshot directory. Use
`SIDEBAR_RESIZE_BASELINE=1` only for the older measured-label regression;
it expects at least one label to remain stuck after widening. Browser suites
stay outside CI.
