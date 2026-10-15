# HTTP route responsibility and size boundaries

The agent, dashboard and knowledge HTTP entrypoints retain their public
registration functions and existing endpoints. Their implementations now have
explicit responsibility owners instead of unrestricted `max-lines` exemptions.
Every module follows the existing 500 code-line rule, excluding blank and
comment-only lines. The root `eslint.config.js` follows that same rule. No limit
was raised and no new exception was added; unrelated grandfathered debt remains
outside this refactor.

## Responsibility owners

`agents.ts` composes creation/clone, configuration, appearance, binding and
activity registrations. Creation and configuration receive the same canonical
knowledge access instance for agent core documents. Avatar attachment admission
has one implementation shared by creation, configuration and appearance.
Existing document, delete, specialist, index and model-catalog registrars remain
in the composition.

`dashboards.ts` owns dashboard and widget mutation/read flows. Source ingestion
and credentials belong to `dashboard-sources-routes.ts`; snapshot/embed and
sharing operations belong to `dashboard-sharing-routes.ts`. The shared request
context owns live actor admission, selected-team membership, widget lookup,
delta publication and safe error mapping. All registrars receive that same
context, and the wire validators live in the dashboard contract module.

`knowledge-base.ts` composes spaces, page edits and version history, and retains
search. Every registration receives the same provider/access instance. History
owns the existing lazy spreadsheet restore context and reuses the process-owned
context when supplied. Creation receipts remain on the canonical transaction
path; publication and move revision/version guards are unchanged.

The product homes and doorways remain Agents, Dashboards and Documents. This
change adds no screen, control or alternate authorization path.

## Verification

`pnpm lint:size-boundaries` rejects a synthetic 501-code-line source at each of
the three former exemptions and at the lint policy itself. It also runs inside
root lint, so restoring an unrestricted exemption or raising the cap fails CI.

The source audit compared all 56 owned method/path pairs and exact handler
bodies against the pre-refactor registration modules. They are identical.
Changed-source ESLint, whitespace and test discovery pass; new route modules
have at most 338 physical lines. The root configuration's cap is enforced by
the same code-line measurement as TypeScript modules.

The focused API gate is:

```sh
pnpm exec turbo run test:route-size-boundaries --filter=@nessie/api --concurrency=1
```

Export an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the documented hosted
fixture encryption ring. The task retains dependency builds and does not cache
database results. It covers the 56-endpoint registration/authentication barrier,
agent avatar/binding/creation guards, knowledge access/shares/history, durable
creation receipts and guarded publication/moves.

At frozen `9b2977ae8`, the API dependency build passed 36/36 on Windows Maxis
(one compiler, 5 GiB heap). The uncached route gate passed 45/45 with no skips
against the exclusive Fedora database; all 35 prerequisite builds were cached.
Its registration case exercised all 56 owned endpoints and authentication before
database access. The cap regression passed 4/4; changed-source ESLint, markdown,
whitespace and test discovery passed. Unchanged worker, knowledge-package,
native and browser suites were not rerun for this refactor.
