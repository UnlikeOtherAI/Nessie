# Wireframe packages

## Delivery contract

Documents and Project Docs offer a wireframe package as one item. Opening it
shows the existing wireframes renderer, clickable page navigation, Cards/Lines
and an editing conversation on the right. Cards is the initial mode; changing
the mode changes the package for everyone. The browser is the delivery target.

A package is a versioned collection of named UTF-8 files, stored unpacked.
Wireframe packages contain `content/manifest.yaml`, `content/sitemap.yaml`,
shared components/templates and individual `content/pages/*.yaml` files. Export
creates a normal ZIP named `<name>.wf.zip`; importing that ZIP restores the
editable package. Rendering consumes the same files through the existing
`UnlikeOtherAI/wireframes` engine, pinned to a committed revision.

Package mutations are atomic, versioned deltas with explicit preconditions.
A stale edit cannot overwrite another writer. Shared component edits invalidate
the whole package preview, including viewers on other pages. The existing
document live lane carries invalidations; reconnect loads the authorized
current snapshot. The existing collaboration strip shows participants throughout
the package, with a page/file anchor rather than a separate presence service.

Each person has one durable editing conversation per wireframe package, with DeepSeek
Flash, the ordinary agent runtime and its context management. The drawer reuses
the conversation UI. The current package and page are explicit context; private
conversation history is never broadcast to other package viewers. Every read
and mutation checks selected-team and document entitlement. Identity display
continues to resolve through UOA.

## Acceptance evidence

- Create and open a package through Documents and Project Docs.
- Follow links between rendered pages; exercise Cards and Lines at desktop and
  phone widths, with a second viewer observing the shared selection.
- Edit through a real DeepSeek conversation, follow up in the same conversation,
  reopen it, and verify retained context and precise file deltas.
- Edit a shared footer while another browser views a different page; observe
  the change and the existing-style participant strip without reloading.
- Refuse stale conflicting changes, malformed packages and unauthorized reads;
  reconnect without losing saved content or exposing another team's package.
- Download `.wf.zip`, inspect its paths and YAML, then import and navigate it.
- Run focused automated gates, translations and headless browser journeys;
  retain matching base/final screenshots for visibly changed states.
- Exercise the deployed revision with the authorized FullSend account and real
  agent, recording what was observed separately from CI and deployment status.

## Current state

Implementation in progress. No capability or verification is complete yet.
Reference checkouts are read-only: the wireframes primary checkout contains
uncommitted rendering changes, and the mobile editing example is on its own
`codex/interactive-designs-01a1a66a` branch.
