# Ticket document links: verification

The ticket's Documents section links readable documents and folders from the
selected team's project and general knowledge libraries. If the board cannot
read the source, confirmation creates an independent copy in the ticket's project.

## Environment and revisions

- Windows 11 on Minis, headless Chrome, Vite on port 18865.
- Local verification used the permitted Minis fallback after Maxis's scratch disk
  saturated. No native application build or install was needed.
- Before screenshots: `a7a752b532`, rendered from a separate base worktree.
- After screenshots: product source `94bf1b8aab`, retained unchanged in this
  evidence revision. Both captures use the light theme and the same ticket fixture.
- Desktop: 1280 × 900. Mobile: 390 × 844.

## Results

`pnpm --filter @nessie/admin test:e2e:ticket-document-links` passed on both
viewports. The browser used the real ticket dialog, picker, Documents reader
and folder browser over a controlled API transport. It linked a document and a
folder, opened their contents, removed a link without deleting its source,
cancelled and confirmed a copy, retried link and storage failures, recovered
from a queued-copy failure, and displayed an unavailable source without its
title. No uncaught browser errors or horizontal overflow occurred. The changed
states in the screenshots were visually inspected.

The focused Turbo gates passed with `DATABASE_URL` exported to an isolated,
migrated PostgreSQL database: 35 API tests and 4 worker tests, none skipped.
They exercised the real route and service permissions, team/project boundaries,
read-only source access, direct-share revocation, retained-version restrictions,
independent file bytes and embedded references, current spreadsheet cells, copy
compensation, and folder hierarchy across queued batch boundaries.

The production instance and live SSO accounts were not used. The unchanged
document reader and folder browser are covered by the journey but omitted from
screenshots; only the visibly changed ticket states are shown.
