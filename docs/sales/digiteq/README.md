# Nessie for Digiteq Automotive

The client document, in English and Czech, and everything that builds it.

| File | What it is |
|---|---|
| `nessie-for-digiteq.en.md` | The document. English, and the source of truth for its text. |
| `nessie-pro-digiteq.cs.md` | The same document in Czech. |
| `screenshots/` | Sixteen whole-window captures of a running instance, with `captions.json`. |
| `markdown.mjs` | The small Markdown renderer both builds share, so the print and review renderings cannot drift. |
| `build.mjs` | Markdown → print-ready HTML → A4 PDF. |
| `build-artifact.mjs` | Markdown → one review page carrying both languages behind a switch. |

Build everything:

```bash
CHROMIUM_PATH="…/Google Chrome for Testing" node docs/sales/digiteq/build.mjs
node docs/sales/digiteq/build-artifact.mjs
```

`SKIP_PDF=1` builds the HTML without Chromium. The `.html` and `.pdf` outputs
are derived and are not committed; the Markdown and the screenshots are.

## Re-taking the screenshots

The pictures come out of a real instance, seeded by
[`admin/e2e/digiteq-shots`](../../../admin/e2e/digiteq-shots). The board is
built through the same REST routes a person's clicks call, so a UI change that
moves one of these surfaces breaks the capture run instead of leaving this
document describing a screen that no longer exists.

```bash
# A throwaway database, this worktree's ports, nothing shared.
docker run -d --name nessie-digiteq-pg -p 55446:5432 \
  -e POSTGRES_USER=nessie -e POSTGRES_PASSWORD=nessie -e POSTGRES_DB=nessie \
  pgvector/pgvector:pg16
export DATABASE_URL=postgresql://nessie:nessie@127.0.0.1:55446/nessie
pnpm --filter @nessie/api exec prisma migrate deploy
CHROMIUM_PATH="…" node admin/e2e/digiteq-shots/run.mjs   # or: run.mjs 01-kanban-board
```

The run starts its own API and admin, seeds the organisation, walks the
manifest in `run.mjs` and writes `screenshots/`. Each entry carries the
caption the document prints under it, so changing a claim and changing its
evidence stay one edit.

The organisation, its people, the supplier and the part numbers are invented
and carry a `.example` domain. No Digiteq data is used. One capability —
deep research — needs a live external service and is therefore not captured;
the document says so rather than drawing it.
