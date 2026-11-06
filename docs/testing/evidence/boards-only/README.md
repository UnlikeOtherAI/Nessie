# Board style removal

Captured on Windows 11 Maxis with headless Chrome and the source Vite server
on port 5485. HTTP fixtures exercise the real project settings, board settings
and New board dialog. Desktop is 1280 × 800; phone is 390 × 844, both at 2×.

Before images use the admin source at base revision `1e12fa4cd0` and a stored
board style. After images use this PR's admin source without a style field.
Each pair uses the same route, fixture data, theme and viewport.

The browser journey checks empty-name validation, failed-create retry without
losing the name, successful creation, rename and persistence after reload, then opening the board
from its General settings.
Requests are inspected to confirm no style is submitted. The affected surfaces
are New board, Settings → Boards and board General settings. Navigation to
these surfaces uses existing routes.

The local browser journey uses HTTP fixtures, not a running API/database.
Prisma client generation, translation lint and focused unit checks ran locally.
The complete PostgreSQL upgrade path remains a CI check; it was not run locally
because this host has no available PostgreSQL service or Docker runtime.
