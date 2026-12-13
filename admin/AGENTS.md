# Admin (`admin/`) Agent Instructions

- **Before designing or editing UI:** Load [`.agents/skills/nessie-admin-ui-and-navigation/SKILL.md`](../.agents/skills/nessie-admin-ui-and-navigation/SKILL.md) and [`skills/ui-design/SKILL.md`](../skills/ui-design/SKILL.md).
- **Dev loop:** Run `pnpm dev` from repo root (Vite HMR on port `5455` or `NESSIE_ADMIN_PORT`, polling enabled). Do not run `pnpm --filter @nessie/admin build` during local development — it is for production/CI bundle-budget checks only.
- **Verification:**
  - Unit tests: `pnpm test:changed` or `pnpm test:admin:component <id>` (no `DATABASE_URL` needed for pure admin unit tests).
  - Lint gates: `pnpm lint:admin-first-load`, `pnpm lint:navigation-surfaces`, `pnpm lint:related-surfaces`, `pnpm lint:translations`.
  - Visual check: verify rendered screens with **headless Playwright** against `http://localhost:<admin port>/<path>` (never run UI/Playwright suites in CI; never commit screenshots).
- **User docs:** Every user-visible change updates `nessie.works/docs` in the same PR ([`skills/product-docs/SKILL.md`](../skills/product-docs/SKILL.md)).
