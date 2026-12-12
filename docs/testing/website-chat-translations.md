# Website chat translations

The contract and reachable editor are described in the
[widget guide](../plans/2026-10-16-website-chat/widget.md#words).
No schema migration or native bundle is needed: localization belongs to the
existing appearance JSON and the browser widget.

## Focused checks

Export `DATABASE_URL` for Turbo invocations as required by the testing standard.
The focused localization suites have no database dependency. Build prerequisites
must finish before tests import their output.

```sh
pnpm exec turbo run test typecheck --filter=@nessie/website-chat --filter=@nessie/schemas --concurrency=2
pnpm exec turbo run test:website-chat-localization --filter=@nessie/api --concurrency=2
pnpm lint:translations
WEBSITE_CHAT_LOCALIZATION_ONLY=1 pnpm --filter @nessie/admin test:e2e:website-chat
pnpm --filter @nessie/website-chat test:e2e:localization
```

The API localization gate depends on the schema build only: its module imports
no runtime database/provider implementation. It verifies the exact displayed
consent, saved translations, delegated website keys and stale source rejection.
Schema tests bound locales/keys/text and keep the fixed AI disclosure outside
editable slots. Widget tests cover page/browser/fixed locale precedence,
regional fallback, host exceptions, missing keys and protected disclosure.

Browser checks are local only. Capture both 1280 and 390 px, with synthetic data,
outside the checkout. Exercise both text-ownership modes, translation autosave,
Czech page/English browser, language switching with a draft and checked consent,
server intake payload, and missing website keys. Inspect the real widget, not a
second preview implementation. PR screenshots use GitHub attachments.
