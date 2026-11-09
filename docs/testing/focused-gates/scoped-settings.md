# Scoped-settings administration authority

Run `pnpm exec turbo run test:scoped-settings --filter=@nessie/api --concurrency=1`
with `DATABASE_URL` and `TZ=UTC` exported. The Fastify route fixture uses fake
Prisma, signed subject assertions and mocked UOA HTTP: it checks that the API
instance assurance resolver permits an organisation-policy read for a live UOA
admin, refuses a live member despite a stale local owner role, and returns 503
when the original assurance is unavailable without calling upstream. Denied and
unavailable writes must stop before persistence. The gate also checks the write
body contract. It has no PostgreSQL or live UOA coverage; exporting a database
URL does not add that coverage. After deployment, verify the signed-in Admin →
AI models → organisation policy “AI on people's own computers” reads and saves
through `/api/settings/scoped`; the fixture does not establish that live flow.
See [scoped-settings authority](../../standards/scoped-settings.md).

