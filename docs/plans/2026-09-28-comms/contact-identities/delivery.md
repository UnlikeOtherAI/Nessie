# Delivery

Three waves, each one worktree and one PR, in order, because the admin needs
the contracts built first. Within a wave the path list is exclusive:
a wave that must touch a path outside its list stops and reports. Every wave
ends with the repo gates green (`pnpm lint`, typecheck, the package test
scripts, never piped through `tail`) and the PR description stating what was
not verified.

## 1. Wave 1 — schema, services, API, migration, tests

Owns:

- `api/prisma/schema.prisma` ([identity model](identity-model.md) §5,
  [suggestions](suggestions.md) §3, [merge](merge.md) §5) and one migration
  `api/prisma/migrations/<ts>_comms_contact_identities/migration.sql`
  including the backfill ([identity model](identity-model.md) §6);
- `packages/schemas/src/comms-contacts.ts` (new), edits to
  `comms-customers.ts` (summary `emails`/`phones`; retire the link schemas)
  and `customer-comms.ts` (`contactId`, `customerSeed`, `contact`,
  `identityId`, `contact` query);
- `packages/team-admin/src/comms-contact-identity.ts` and
  `comms-contact-names.ts` (new: the fold, `nameKey`, the exact-name pass,
  the name-embedding claim) and the call in `comms-mailbox-sync.ts:198-227`;
  `packages/team-admin/src/index.ts` exports;
- `packages/schemas/src/comms-contact-jobs.ts` (new) and the constants and
  verdict schema in `comms-contacts.ts` ([api](api.md) §1, §6);
- `worker/src/control/comms-contact-name-embed.ts` and
  `comms-contact-judge.ts` (new), their two subscriptions in
  `worker/src/worker-subscriptions-core.ts`, and the first-boot backfill
  entry in `api/src/` where the API runs its startup passes;
- `worker/test/comms-contact-judge.test.ts`, the mock-LLM scenario for it,
  and `worker/test/fixtures/contact-judge-names.json`
  ([suggestions](suggestions.md) §6.6); the manual real-model script
  `worker/scripts/contact-judge-eval.mjs`;
- `api/src/services/comms/contacts/*` (new: `access.ts`, `suggestions.ts`,
  `merge.ts`, `normalise.ts`), `customer-provider.ts`,
  `hubspot-customer.ts`, `deepcrm-customer.ts` (`findByIdentity`,
  `listByLifecycle`, `emails`/`phones`, HubSpot merge, DeepCRM
  `crm_merge_records`/`crm_unmerge`), `customer-authority-access.ts` if a
  helper is needed;
- `api/src/routes/comms/contacts.ts`, `contact-suggestions.ts`,
  `contact-merges.ts` (new), registration in the comms route index; delete
  `customer-links.ts`; edit `customer-read.ts` and `customer-authorities.ts`
  ([api](api.md) §7), `customer-comms-conversations.ts` (summary fields,
  `contact` criterion, search over identity fields), and the where-builder
  extracted by the Dashboard slice;
- `api/src/routes/comms/customer-authorities.ts` DeepCRM body gains
  `phoneAttribute`;
- tests under `api/test/` and `packages/team-admin/test/` (§4, cases 1–14).

Done means: the migration applies to a throwaway database on top of the whole
existing chain, every case in §4 marked *wave 1* passes on Postgres and
against the mock LLM, `NAME_SHORTLIST_MAX_DISTANCE` is calibrated and its
value recorded with the fixture in `docs/standards/comms-contacts.md`, and the
retired routes are gone from the route index.

**As built:** wave 1 also edited, outside the list above and only as far as
the change needed: the schemas package index (exports),
`api/prisma/deploy-incompatible-migrations.json` (the dropped table),
`api/src/register-api-routes.ts` (the comms route registration),
`api/src/services/comms/customer-provider-resolution.ts` (DeepCRM's phone
attribute), `api/src/routes/customer-comms-endpoints.ts` (a manual sync's
origin, embedding model and HubSpot evidence), `api/src/routes/comms/overview.ts`
(the Dashboard queue's contact names), `api/src/db/reconcile-cli.ts` (the
post-migrate pass), `worker/scripts/contact-judge-eval.mjs` (the manual run),
`api/src/services/comms/conversation-summary.ts` (the Inbox slice's summary
builder, which now also takes the first stream's contact) and, for the new
required conversation fields, `admin/e2e/comms/fixtures.mjs`.

## 2. Wave 2 — admin

Owns:

- `admin/src/facades/comms-contacts/{keys,hooks}.ts` (new); edits to
  `admin/src/facades/comms-crm/{keys,hooks}.ts` (retire links, keep
  `useCustomers`/`useCreateCustomer`) and `admin/src/facades/comms/hooks.ts`
  (summary fields, `contact` filter);
- `admin/src/pages/comms/CommsContactsPage.tsx`, `CommsContactDetailPage.tsx`
  (new); delete `CommsCustomersPage.tsx`; `CommsCustomerDetailPage.tsx` gains
  the "Record only" line and loses the chooser query;
- `admin/src/components/features/comms/contacts/*` (new: `SuggestionRow.tsx`,
  `MergeReviewDialog.tsx`, `RecordLinkDialog.tsx`, `ContactPickerDialog.tsx`,
  `IdentityRow.tsx`, `ProviderMarks.tsx` unless the Dashboard slice already
  exports the marks), `components/features/comms/dashboard/MergeSuggestionsCard.tsx`,
  `CustomerContextPanel.tsx` (rewrite), `CustomerIdentityTile.tsx` (seed by
  contact id where a contact exists);
- `admin/src/pages/CommsPage.tsx` (row label and seed, `contact` chip),
  `admin/src/pages/comms/CommsDashboardPage.tsx` (card slot),
  `admin/src/pages/comms/CommsCrmSettingsPage.tsx` (phone attribute field);
- `admin/src/layouts/admin-shell/CommsSidebarNav.tsx` (Contacts children);
- `admin/src/navigation/surfaces.ts`, `admin/src/router.tsx`
  ([surfaces](surfaces.md) §9);
- `admin/src/i18n/locales/*/commsCrm.json` and `comms.json` (the chip);
- unit tests under `admin/test/` (§4, cases 15–18).

Done means: the four gates green, the totality lint green, screenshots of
every screen in §4 case 19 attached to the PR at 1280 and 390 px in light and
dark, taken headlessly against this worktree's admin port.

**As built:** wave 2 also edited, outside the list above and only as far as
the change needed: `packages/schemas/src/comms-contacts.ts` and
`api/src/services/comms/contacts/read.ts` (the summary's `channels`, and the
suggestion list's page sizes — api.md §1 As built), `packages/schemas/src/comms-customers.ts`
(the retired link shapes, as wave 1 left them to this wave), the Inbox's own
components since the Inbox rework moved them out of `CommsPage.tsx`
(`CommsQueue`, `CommsQueueRow`, `CommsReader`, `CommsMessageGroup`,
`CommsInboxChips`, `inbox-criteria.ts`, and the shared `FilterChipList`),
`components/features/comms/dashboard/LifecycleSection.tsx` (the stage tiles
open their stage, as [dashboard](../dashboard.md) §4 asked of this work),
`facades/comms/overview.ts` (the lifecycle read can wait), `facades/comms-crm/setup-errors.ts`
(the phone attribute), `facades/pagination/usePagedList.ts` (an optional
poll), `components/primitives/icons/registry.ts` (the `merge` and
`lifecycleStage` marks), `router-lazy-pages.ts`, `admin/test/skeleton.test.ts`
(the contact read may not replay another contact), and `admin/e2e/comms/`
(the Inbox fixture's contact, the customer panel's copy, the phone menu's two
All rows, and the revoked-access case now walking the record page and the
Contacts list).

## 3. Wave 3 — browser suite and documentation

Owns:

- `admin/e2e/contact-identities/{run.mjs,fixtures.mjs}` (new) and the
  `test:e2e:contact-identities` script in `admin/package.json`, following
  `admin/e2e/comms/run.mjs` (intercepted API, no account touched); extend
  `admin/e2e/comms/fixtures.mjs` where the Inbox fixture needs the new summary
  fields;
- `docs/standards/comms-contacts.md` (new: the invariants — a contact has no
  profile columns and the sender name is channel data; evidence is
  structural, exact name equality as the user authorised it, and everything
  else model-judged with the fold defined once; a pair is judged once and
  `not_same` stands; contacts never cross a team; a merge is local first and
  CRM second; dismissal is durable; the calibrated shortlist distance and its
  fixture), one routing sentence in `AGENTS.md` → Architecture, `AGENTS.md` →
  the suite entry;
- `docs/plans/2026-09-28-comms/interface.md` §7 (contact matching now has a
  home), `implementation.md` (the merged slice), and `dashboard.md` §1's
  sentence that the card waits for this design (after that slice has merged;
  if it has not, report and leave it).

## 4. Verification cases

Cases marked **red first** are written against the code without the guard
they defend, shown failing in the PR, then made green.

| # | Wave | Case |
| --- | --- | --- |
| 1 | 1 | Ingesting a thread from `"Jana Nováková" <jana@example.cz>` creates one identity with `senderKey = jana@example.cz`, `senderLabel = Jana Nováková`, one contact in the endpoint's team; a second thread from `JANA@example.cz` reuses it. A `from` with whitespace inside the address creates no identity and the stream keeps `identityId` null. |
| 2 | 1 | Two endpoints in two teams receiving from the same address produce two contacts; `GET /api/comms/contacts` for a viewer of team A lists one and never the other; `POST …/merge` naming a team-B contact answers 404, not 409. |
| 3 | 1, **red first** | A dismissed merge suggestion re-evaluated with the same evidence stays `dismissed` (first with the status guard removed from the upsert: the row flips to `open` and the test fails). |
| 4 | 1 | Contacts named "Jana Nováková" (email) and "Jana Novakova" (WhatsApp) with no CRM link produce no structural row and one judge job; the same two with a HubSpot record (stubbed) holding both the email and the phone, linked to the first, produce exactly one `merge` row with `crm_phone` evidence, no `link` row, and no judge call for that pair (§4 of suggestions: a pair with a suggestion row is never judged). |
| 5 | 1 | Two Instagram identities on two endpoints with `handle = kilofan` produce one `merge` row; a third identity with `handle = kilofan2` produces none. |
| 6 | 1 | A `link` suggestion whose record the viewer cannot read (DeepCRM stub answers NOT_FOUND) is absent from the list and the count. |
| 7 | 1 | Merge: identities move, the merged contact redirects, `GET` answers `merged` with the survivor, conversations of both are listed under the survivor via `?contact=`, the Inbox row label is the survivor's, and the activity rows exist on both. Repeating the same request answers 409 `CONTACT_MERGED` with the same survivor. |
| 8 | 1 | Merge then unmerge: identities and the record link return, the pair row is `dismissed` with `resolution: 'unmerged'`, conversations are untouched; a second unmerge answers 409. |
| 9 | 1 | Merge with both contacts linked to different HubSpot records and `crm.mergeRecords: true`: the stub receives one merge call; unmerge restores the contact without a link and the response says so. With `mergeRecords: false`, the superseded link is revoked with `merge_superseded` and no call is made. Without `crm` at all: 400 `CRM_CHOICE_REQUIRED`. |
| 10 | 1 | Merge with DeepCRM where the stub answers `APPROVAL_REQUIRED`: the merge is recorded with `crmState: 'approval_required'`, the local merge stands, retry after the stub answers success flips it to `done` with `crmMergeRef`; retry on `done` makes no call. |
| 11 | 1 | Split refuses the only identity with 409 and otherwise creates a contact in the same team holding it. |
| 12 | 1 | Two concurrent merges of one pair: one 200, one 409 `CONTACT_CHANGED`. |
| 13 | 1 | Migration on a throwaway database seeded with the pre-migration schema: streams gain identities; two active `comms_customer_links` for one identity to different records leave one link and one `contact_record_unlinked` activity with `migration_conflict`; the old table is gone. |
| 14 | 1 | Acting standing: a `responder` on one of the endpoints gets 403 `CONTACT_FORBIDDEN` naming that endpoint; a `manager` on all succeeds; `canAct` in the detail agrees. |
| 15 | 2 | The Contacts children are open beside the Inbox's on every route and each child's active state matches its URL, extending the Dashboard slice's menu test. |
| 16 | 2 | `SuggestionRow` renders both sides, the evidence chips in order, and disabled controls with the standing title when `canAct` is false. |
| 17 | 2 | `MergeReviewDialog` shows the CRM block only when both records differ in one authority, defaults DeepCRM on and HubSpot off, and posts exactly the `crm` body the choice implies. |
| 18 | 2 | The same seed gives the same avatar for a contact before and after a merge on the survivor; the merged contact's old address replaces to the survivor's. |
| 19 | 2, 3 | Screenshots, 1280 and 390, light and dark: the Contacts list with data, filtered-empty and no-authority Lifecycle; the Suggestions view Open and Dismissed; a contact detail with three identities, a linked record and an open suggestion; the review dialog with and without the CRM block; the Dashboard with the card and without it; the customer panel with a suggestion notice; on the phone, Back from the detail to the list with a chip intact and Back closing an open dialog first. |
| 20 | 3 | The fixture suite walks: dismiss a row and see it under Dismissed; merge from the Dashboard card and land on the survivor's notice; open a conversation from the contact and Back (asserting whichever parent the framework gives, per [dashboard](../dashboard.md) §2); link a record from the customer panel; a judged row's chip title and the dialog's "Why" line. |
| 21 | 1, **red first** | Exact name: every exact pair in the [suggestions](suggestions.md) §6.6 fixture yields `exact_name` with **zero** model calls (the mock LLM records none), and "Žofie Kučerová" / "Zofie Kucerova" yields none — first with the fold's `normalize('NFC')` removed, so the NFD/NFC pair fails to match and the test is red. A label equal to its own address yields no `nameKey`. |
| 22 | 1 | Two identities of the same contact with equal `nameKey` produce nothing; the pair must be across contacts and inside one team, and the same name in another team produces nothing. |
| 23 | 1 | The name embedding is claimed in the intake transaction with the label's hash and the deployment model; the job rechecks the hash and writes `indexed`; a label change forms a new claim and vector; a label that is the sender key claims nothing. |
| 24 | 1 | The judge job walks the shortlist for the fixture pairs against the mock LLM scenario: `same` writes a judgement and one `model_judgement` suggestion with the reason; `not_same` and `unsure` write a judgement and no row; each pair is asked exactly once (a second job for either identity makes no call); a changed label changes the hash and asks again; `judgedAt` is set. |
| 25 | 1, **red first** | A pair with a dismissed suggestion is never sent to the judge (first with the "any status" filter narrowed to `open`, so the dismissed pair is asked again and the test is red). |
| 26 | 1 | The per-team hourly cap: the 201st judgement in an hour re-enqueues with a delay and makes no call; another team is unaffected. |
| 27 | 1 | Signing deployment: a judge job without an origin asks nothing and leaves `judgedAt` null; a viewer's `GET /api/comms/contacts/:id` enqueues it with the viewer's origin and the call carries `userId` and `uoaIdentity`, `systemComponent: 'comms-contact-judge'`, and is metered. Non-signing deployment: the same job runs as `system`. |
| 28 | 1 | Judge input never contains a message body: the recorded prompt for every fixture pair contains only names, handles, providers and endpoint labels; a label with a detected secret excludes its identity. |
| 29 | 2 | `SuggestionRow` renders "Same name" and "Looks like the same person" in the ranking order, the model chip with the reason as its title, and the dialog's "Why" and "Judged by" lines. |

## 5. What this does not verify

No live HubSpot portal, DeepCRM instance or messaging provider is touched.
The HubSpot merge path and search filter names are asserted against the
stub the adapter tests already use (`api/test/comms-customer-providers.test.ts`)
and must be confirmed against a real portal before the first pilot merge, as
[customer facade](../customer-facade.md) says of the adapter tests generally.
