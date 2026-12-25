# Public website focused checks

Browser journeys run locally and headless, never in CI. Package tests run
through Turbo under the [testing standard](../standards/testing.md).

- Public website language selection — `@nessie/web` unit tests through Turbo,
  plus the local headless `pnpm --filter @nessie/web test:e2e:language` journey
  for automatic country selection, saved choices, explicit links, lookup and
  storage failures (including manual British English, failed writes, reload
  and pending lookup), and desktop/phone flag-menu interaction. See
  [website localisation](../standards/website-localisation.md#choosing-a-language).

- Website chat — the contract's own tests run in `@nessie/schemas` `test` (`src/__tests__/website-chat.test.ts`), the widget's in `@nessie/website-chat` `test` (its look under a strict Content-Security-Policy is the local `pnpm --filter @nessie/website-chat check:csp`, headless Chromium, never CI), and the admin page's headless journey is `test:e2e:website-chat` on `@nessie/admin`; see [browser suites](browser-suites.md) and [the plan](../plans/2026-10-16-website-chat/overview.md#verification-built-here). The server's admin routes, the `web` endpoint record, a person's reply to a visitor and `GET /api/widget/v1/chat.js` are `test:website-chat-admin` on `@nessie/api` (Turbo, with a migrated `DATABASE_URL` and `TZ=UTC`); the Support template's prompt and policy are in `@nessie/team-admin` `test` (`test/website-chat-support-template.test.ts`). The public routes and intake have the Postgres gate `test:website-chat-public` on `@nessie/api` (export `DATABASE_URL`); it also checks primary-locale greeting translation, shared cache hits, source-generation invalidation, disabled policy, retries and publisher revocation. [api.md → Tests](../plans/2026-10-16-website-chat/api.md#tests) lists the full coverage.
- Website chat CRM capture — `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:website-chat-crm --filter=@nessie/worker` on a migrated database: the worker job against real rows with a fake DeepCRM that records every call and whom it was signed as ([the plan](../plans/2026-10-16-website-chat/api.md#the-crm-capture-built)). It proves no live DeepCRM or HubSpot write.
- Website chat agent boundary — `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:website-chat-agent --filter=@nessie/worker` on a migrated database: a visitor's wake gets only the Clients tools and knowledge reads fenced to the widget's team-wide answer folders, a read outside them is refused, and the widget's daily budget and pause stop the agent ([the Support agent](../plans/2026-10-16-website-chat/support-agent.md#verification-to-write-with-it)).

## Self-hosting

1. Run `pnpm --filter @nessie/web test:ui` for the pricing, licence and
   installation links. With the website running, use
   `WEB_E2E_ORIGIN=http://127.0.0.1:5173 node web/e2e/install-prompt.mjs`
   to check clipboard success and refusal, the manual instructions and the
   full licence in each language.
2. Follow [the local installation](../self-hosting.md) without GitHub
   credentials. Check the owner setup link, web app and proxied readiness
   response. Keep the setup link private.
3. Run `pnpm --filter @nessie/runtime exec node --test --import tsx test/deepsignal-mcp-identity.test.ts`.
   Start the self-hosted API and worker with DeepSignal explicitly
   disconnected and without a UOA client secret. Check readiness, the
   signed config and public keys before approval.
4. Test UOA Admin separately. On a public HTTPS deployment, approve the
   integration and check the organisation and team after sign-in. On a
   private network, report any failure to fetch the config separately
   from service readiness.
